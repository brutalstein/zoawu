#include "ZwEar.h"
#include "ZwGame.h"
#include "ZwMind.h"
#include "ZwPerson.h"
#include "Async/Async.h"
#include "Camera/PlayerCameraManager.h"
#include "Components/AudioComponent.h"
#include "Components/PrimitiveComponent.h"
#include "Engine/World.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "Kismet/GameplayStatics.h"
#include "Materials/MaterialInterface.h"
#include "Sound/SoundAttenuation.h"
#include "Audio.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "Sound/SoundGenerator.h"
#include "TimerManager.h"

UZwEar::UZwEar() { PrimaryComponentTick.bCanEverTick = true; }

namespace
{
	const FName MusicNames[] = { TEXT("calm"), TEXT("tense"), TEXT("hunted"), TEXT("won"), TEXT("lost") };
	constexpr int32 MusicRate = 48000;
	constexpr float VoiceReach = 2200;

	bool ReadTake(const FString& File, TArray<uint8>& Bytes, FWaveModInfo& Info)
	{
		return !File.IsEmpty() && FPaths::IsRelative(File) && !File.Contains(TEXT("..")) && !File.Contains(TEXT(":"))
			&& FFileHelper::LoadFileToArray(Bytes, *(FPaths::ProjectContentDir() / TEXT("Zoawu/Play") / File))
			&& Info.ReadWaveInfo(Bytes.GetData(), Bytes.Num())
			&& Info.pBitsPerSample && Info.pFormatTag && Info.pSamplesPerSec && Info.pChannels && Info.pAvgBytesPerSec && Info.SampleDataStart
			&& *Info.pBitsPerSample == 16 && *Info.pFormatTag == FWaveModInfo::WAVE_INFO_FORMAT_PCM
			&& *Info.pSamplesPerSec > 0 && *Info.pChannels > 0 && Info.SampleDataSize > 0;
	}

	// The audio render thread crosses the seam within its own buffer.
	class FZwScore : public ISoundGenerator
	{
	public:
		FZwScore(TSharedPtr<const TArray<uint8>, ESPMode::ThreadSafe> InPCM, int32 InChannels, bool bInLoop) : PCM(InPCM), Channels(InChannels), bLoop(bInLoop) {}
		virtual int32 GetNumChannels() const override { return Channels; }
		virtual bool IsFinished() const override { return bDone; }
		virtual int32 OnGenerateAudio(float* Out, int32 Count) override
		{
			if (!PCM.IsValid() || PCM->Num() < static_cast<int32>(sizeof(int16)))
			{
				FMemory::Memzero(Out, Count * sizeof(float));
				bDone = true;
				return Count;
			}
			const int16* Samples = reinterpret_cast<const int16*>(PCM->GetData());
			const int32 End = PCM->Num() / sizeof(int16);
			for (int32 i = 0; i < Count; ++i)
			{
				Out[i] = At < End ? Samples[At++] / 32768.f : 0;
				if (bLoop && At == End) At = 0;
			}
			bDone = At == End;
			return Count;
		}
	private:
		TSharedPtr<const TArray<uint8>, ESPMode::ThreadSafe> PCM;
		int32 Channels, At = 0;
		bool bLoop, bDone = false;
	};
}

ISoundGeneratorPtr UZwScoreWave::CreateSoundGenerator(const FSoundGeneratorInitParams&)
{
	return MakeShared<FZwScore, ESPMode::ThreadSafe>(PCM, NumChannels, bLooping != 0);
}

USoundBase* UZwEar::Load(const FString& Path)
{
	if (const TObjectPtr<USoundBase>* Had = Loaded.Find(Path)) return *Had;
	return Loaded.Add(Path, LoadObject<USoundBase>(nullptr, *Path));
}

USoundAttenuation* UZwEar::Reach(float Far)
{
	TObjectPtr<USoundAttenuation>& Found = Reaches.FindOrAdd(FMath::RoundToInt(Far));
	if (!Found)
	{
		Found = NewObject<USoundAttenuation>(this);
		FSoundAttenuationSettings& How = Found->Attenuation;
		How.bAttenuate = How.bSpatialize = true;
		How.DistanceAlgorithm = EAttenuationDistanceModel::NaturalSound;
		How.AttenuationShapeExtents = FVector(FMath::Min(200.f, Far * 0.1f));
		How.FalloffDistance = Far;
		How.bEnableOcclusion = true;
		How.OcclusionLowPassFilterFrequency = 1800;
		How.OcclusionVolumeAttenuation = 0.6f;
	}
	return Found;
}

void UZwEar::Begin(TSharedPtr<FZwMission> InMission)
{
	Mission = InMission;
	GroundNames.Reset();
	GroundCache.Reset();
	MaxStepFar = 0;
	for (const FZwGround& Each : Mission->Ground)
	{
		const FName StepName(*(TEXT("step_") + Each.As)), RunName(*(TEXT("run_") + Each.As));
		GroundNames.Emplace(StepName, RunName);
		for (const FName Name : { StepName, RunName })
			if (const FZwSound* Sound = Mission->Sounds.Find(Name))
				for (const FZwTake& Layer : Sound->Layers) MaxStepFar = FMath::Max(MaxStepFar, Layer.Far);
	}
	if (MaxStepFar <= 0) MaxStepFar = 2500.f;
	// Loaded before they are asked for, or the first shot stops the picture.
	for (const auto& [Name, Sound] : Mission->Sounds) for (const FZwTake& Layer : Sound.Layers) for (const FString& Path : Layer.Of) Load(Path);
	for (const FZwAir& Each : Mission->Around)
	{
		USoundBase* Sound = Each.Of.Num() ? Load(Each.Of[FMath::RandHelper(Each.Of.Num())]) : nullptr;
		if (USoundWave* Wave = Cast<USoundWave>(Sound)) Wave->bLooping = true;
		Air.Add(Sound ? UGameplayStatics::SpawnSound2D(this, Sound, Each.Volume, 1, FMath::FRandRange(0.f, 5.f), nullptr, false, false) : nullptr);
	}
}

void UZwEar::EndPlay(const EEndPlayReason::Type Reason)
{
	if (IsValid(Song.Get())) Song->Stop();
	if (IsValid(LastSong.Get())) LastSong->Stop();
	for (UAudioComponent* Each : Air) if (IsValid(Each)) Each->Stop();
	for (const auto& [Who, Mouth] : Mouths) if (IsValid(Mouth.Get())) Mouth->Stop();
	Song = LastSong = nullptr;
	Air.Reset();
	Mouths.Reset();
	GroundCache.Reset();
	Super::EndPlay(Reason);
}

void UZwEar::Play(FName Name, const FVector& At)
{
	if (!Mission || Name.IsNone()) return;
	if (const FZwSound* Sound = Mission->Sounds.Find(Name))
	{
		for (const FZwTake& Layer : Sound->Layers)
		{
			USoundBase* Take = Layer.Of.Num() ? Load(Layer.Of[FMath::RandHelper(Layer.Of.Num())]) : nullptr;
			if (!Take) continue;
			// Nothing sounds the same twice.
			const float Volume = Layer.Volume * FMath::FRandRange(0.88f, 1.f), Pitch = Layer.Pitch * FMath::FRandRange(0.96f, 1.04f);
			if (Layer.After <= 0) { UGameplayStatics::PlaySoundAtLocation(this, Take, At, Volume, Pitch, 0, Reach(Layer.Far)); continue; }
			FTimerHandle Later;
			GetWorld()->GetTimerManager().SetTimer(Later, FTimerDelegate::CreateWeakLambda(this, [this, Take, At, Volume, Pitch, Far = Layer.Far] { UGameplayStatics::PlaySoundAtLocation(this, Take, At, Volume, Pitch, 0, Reach(Far)); }), Layer.After, false);
		}
	}
}

bool UZwEar::PlayFile(const FString& File, FName For, const FVector& At)
{
	TArray<uint8> Bytes;
	FWaveModInfo Info;
	if (!Mission || !ReadTake(File, Bytes, Info)) return false;
	float Far = 2000;
	if (const FZwSound* Named = Mission->Sounds.Find(For)) for (const FZwTake& Layer : Named->Layers) Far = FMath::Max(Far, Layer.Far);
	UZwScoreWave* Wave = NewObject<UZwScoreWave>(this);
	Wave->SetSampleRate(*Info.pSamplesPerSec);
	Wave->NumChannels = *Info.pChannels;
	Wave->Duration = static_cast<float>(Info.SampleDataSize) / FMath::Max(1u, *Info.pAvgBytesPerSec);
	Wave->PCM = MakeShared<TArray<uint8>, ESPMode::ThreadSafe>(Info.SampleDataStart, Info.SampleDataSize);
	UGameplayStatics::PlaySoundAtLocation(this, Wave, At, 1, FMath::FRandRange(0.96f, 1.04f), 0, Reach(Far));
	return true;
}

void UZwEar::Speak(const FString& File, AZwPerson* Who)
{
	if (!IsValid(Who)) return;
	TArray<uint8> Bytes;
	FWaveModInfo Info;
	if (!ReadTake(File, Bytes, Info)) return;
	if (UAudioComponent* Before = Mouths.FindRef(Who); IsValid(Before)) Before->Stop();
	USoundWaveProcedural* Words = NewObject<USoundWaveProcedural>(this);
	Words->SetSampleRate(*Info.pSamplesPerSec);
	Words->NumChannels = *Info.pChannels;
	Words->Duration = static_cast<float>(Info.SampleDataSize) / FMath::Max(1u, *Info.pAvgBytesPerSec);
	Words->SoundGroup = SOUNDGROUP_Voice;
	Words->QueueAudio(Info.SampleDataStart, Info.SampleDataSize);
	Who->Mouth.Read(reinterpret_cast<const int16*>(Info.SampleDataStart), Info.SampleDataSize / sizeof(int16), *Info.pChannels, *Info.pSamplesPerSec);
	Who->Mouth.Since = GetWorld()->GetRealTimeSeconds();
	Mouths.Add(Who, UGameplayStatics::SpawnSoundAttached(Words, Who->GetRootComponent(), NAME_None, FVector(0, 0, 68), EAttachLocation::KeepRelativeOffset, true, 1, 1, 0, Reach(VoiceReach)));
}

void UZwEar::Silence(AZwPerson* Who)
{
	if (!Who) return;
	if (TObjectPtr<UAudioComponent> Before; Mouths.RemoveAndCopyValue(Who, Before) && IsValid(Before.Get())) Before->Stop();
}

void UZwEar::EndMusic(bool bWon) { Ending = bWon ? 3 : 4; }

void UZwEar::ChangeMusic(int32 To, TArray<uint8>&& PCM)
{
	if (IsValid(LastSong.Get())) LastSong->Stop();
	LastSong = Song;
	LastGain = FMath::Sqrt(Cross);
	Song = nullptr;
	Playing = To;
	Cross = 0;
	if (PCM.IsEmpty()) return;
	UZwScoreWave* Wave = NewObject<UZwScoreWave>(this);
	Wave->SetSampleRate(MusicRate);
	Wave->NumChannels = 2;
	Wave->Duration = PCM.Num() / (MusicRate * 4.f);
	Wave->SoundGroup = SOUNDGROUP_Music;
	Wave->bLooping = To < 3;
	Wave->VirtualizationMode = EVirtualizationMode::PlayWhenSilent;
	Wave->PCM = MakeShared<TArray<uint8>, ESPMode::ThreadSafe>(MoveTemp(PCM));
	Song = UGameplayStatics::SpawnSound2D(this, Wave, 0.001f);
}

void UZwEar::Score(float Seconds, const FVector& Eye, bool bLook)
{
	const AZwGame* Game = GetOwner<AZwGame>();
	if (!Game || Mission->Music.IsEmpty()) return;
	Held += Seconds;
	if (bLook || State < 0 || Ending >= 0)
	{
		int32 Want = Ending;
		if (Want < 0 && Game->IsHunted()) Want = 2;
		if (Want < 0)
		{
			const bool bTense = Game->IsProvoked() || Game->People.ContainsByPredicate([](const AZwPerson* Who)
			{
				const AZwMind* Mind = Who ? Who->GetController<AZwMind>() : nullptr;
				return Mind && (Mind->Mood == EZwMood::Search || Mind->Mood == EZwMood::Warn);
			});
			Want = bTense ? 1 : 0;
		}
		if (Want != Candidate) { Candidate = Want; Held = 0; }
		if (Want != State && (State < 0 || Ending >= 0 || Held >= (Want > State ? 1.f : 6.f)))
		{
			State = Want;
			UE_LOG(LogTemp, Display, TEXT("ZoawuPlay music state=%s"), *MusicNames[State].ToString());
		}
	}

	int32 Take = State;
	while (Take >= 0 && (!Mission->Music.Contains(MusicNames[Take]) || Unreadable.Contains(Take))) Take = State >= 3 ? -1 : Take - 1;
	if (MusicRead.IsReady())
	{
		TArray<uint8> PCM = MusicRead.Consume();
		if (PCM.IsEmpty()) Unreadable.Add(Reading);
		else if (Reading == Take) ChangeMusic(Take, MoveTemp(PCM));
	}
	if (Take != Playing && !MusicRead.IsValid())
	{
		if (Take < 0) ChangeMusic(-1, {});
		else if (!Unreadable.Contains(Take))
		{
			Reading = Take;
			MusicRead = Async(EAsyncExecution::ThreadPool, [File = Mission->Music.FindRef(MusicNames[Take])]
			{
				TArray<uint8> Bytes, PCM;
				FWaveModInfo Info;
				if (ReadTake(File, Bytes, Info) && *Info.pSamplesPerSec == MusicRate && *Info.pChannels == 2 && Info.SampleDataSize % 4 == 0)
					PCM.Append(Info.SampleDataStart, Info.SampleDataSize);
				return PCM;
			});
		}
	}

	bool bSpeaking = false;
	for (const auto& [Who, Mouth] : Mouths)
		if (IsValid(Who.Get()) && IsValid(Mouth.Get()) && Mouth->IsPlaying() && FVector::DistSquared(Eye, Who->GetActorLocation()) < FMath::Square(VoiceReach))
		{
			bSpeaking = true;
			break;
		}
	Duck = FMath::FInterpTo(Duck, bSpeaking ? 0.4f : 1.f, Seconds, bSpeaking ? 12.f : 3.f);
	Cross = FMath::Min(1.f, Cross + Seconds);
	const float Volume = 0.35f * Duck;
	if (IsValid(Song.Get())) Song->SetVolumeMultiplier(Volume * FMath::Sqrt(Cross));
	if (IsValid(LastSong.Get()))
	{
		LastSong->SetVolumeMultiplier(Volume * LastGain * FMath::Sqrt(1 - Cross));
		if (Cross >= 1) { LastSong->Stop(); LastSong = nullptr; }
	}
}

void UZwEar::Step(const AZwPerson* Who, bool bRuns)
{
	if (!Mission || !GroundNames.Num()) return;
	const FVector At = Who->GetActorLocation() - FVector(0, 0, 85);
	if (const APlayerCameraManager* Eye = UGameplayStatics::GetPlayerCameraManager(this, 0))
	{
		if (FVector::DistSquared(Eye->GetCameraLocation(), At) > FMath::Square(MaxStepFar)) return;
	}
	const FHitResult& Floor = Who->GetCharacterMovement()->CurrentFloor.HitResult;
	const UMaterialInterface* Skin = nullptr;
	if (const UPrimitiveComponent* Below = Floor.GetComponent()) Skin = Below->GetMaterial(Floor.ElementIndex);
	int32 Found = INDEX_NONE;
	if (const int32* Cached = GroundCache.Find(Skin)) Found = *Cached;
	else
	{
		const FString On = Skin ? Skin->GetPathName() : FString();
		for (int32 i = 0; i < Mission->Ground.Num(); ++i)
		{
			if (!Mission->Ground[i].On.ContainsByPredicate([&](const FString& Word) { return Word.IsEmpty() || On.Contains(Word); })) continue;
			Found = i;
			break;
		}
		GroundCache.Add(Skin, Found);
	}
	if (GroundNames.IsValidIndex(Found)) Play(bRuns ? GroundNames[Found].Value : GroundNames[Found].Key, At);
}

void UZwEar::TickComponent(float DeltaSeconds, ELevelTick Kind, FActorComponentTickFunction* Function)
{
	Super::TickComponent(DeltaSeconds, Kind, Function);
	const APlayerCameraManager* Eye = UGameplayStatics::GetPlayerCameraManager(this, 0);
	if (!Eye || !Mission) return;
	const bool bLook = (LookIn -= DeltaSeconds) <= 0;
	if (bLook)
	{
		LookIn = 0.25f;
		FHitResult Roof;
		const FVector At = Eye->GetCameraLocation();
		bUnder = GetWorld()->LineTraceSingleByObjectType(Roof, At, At + FVector(0, 0, 900), FCollisionObjectQueryParams(ECC_WorldStatic));
		// Drop finished voices so Mouths does not grow for the whole mission.
		for (auto It = Mouths.CreateIterator(); It; ++It)
			if (!IsValid(It.Key().Get()) || !IsValid(It.Value().Get()) || !It.Value()->IsPlaying()) It.RemoveCurrent();
	}
	Score(DeltaSeconds, Eye->GetCameraLocation(), bLook);
	Under = FMath::FInterpTo(Under, bUnder ? 1.f : 0.f, DeltaSeconds, 2.5f);
	for (int32 i = 0; i < Air.Num(); ++i) if (Air[i]) Air[i]->SetVolumeMultiplier(FMath::Lerp(Mission->Around[i].Volume, Mission->Around[i].Inside, Under));
}
