#include "ZwEar.h"
#include "ZwPerson.h"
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
#include "Sound/SoundWaveProcedural.h"
#include "TimerManager.h"

UZwEar::UZwEar() { PrimaryComponentTick.bCanEverTick = true; }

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
	// Loaded before they are asked for, or the first shot stops the picture.
	for (const auto& [Name, Sound] : Mission->Sounds) for (const FZwTake& Layer : Sound.Layers) for (const FString& Path : Layer.Of) Load(Path);
	for (const FZwAir& Each : Mission->Around)
	{
		USoundBase* Sound = Each.Of.Num() ? Load(Each.Of[FMath::RandHelper(Each.Of.Num())]) : nullptr;
		if (USoundWave* Wave = Cast<USoundWave>(Sound)) Wave->bLooping = true;
		Air.Add(Sound ? UGameplayStatics::SpawnSound2D(this, Sound, Each.Volume, 1, FMath::FRandRange(0.f, 5.f), nullptr, false, false) : nullptr);
	}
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

void UZwEar::Speak(const FString& File, AZwPerson* Who)
{
	TArray<uint8> Bytes;
	FWaveModInfo Info;
	if (File.IsEmpty() || File.Contains(TEXT("..")) || !FFileHelper::LoadFileToArray(Bytes, *(FPaths::ProjectContentDir() / TEXT("Zoawu/Play") / File)) || !Info.ReadWaveInfo(Bytes.GetData(), Bytes.Num()) || *Info.pBitsPerSample != 16) return;
	if (UAudioComponent* Before = Mouths.FindRef(Who)) Before->Stop();
	USoundWaveProcedural* Words = NewObject<USoundWaveProcedural>(this);
	Words->SetSampleRate(*Info.pSamplesPerSec);
	Words->NumChannels = *Info.pChannels;
	Words->Duration = static_cast<float>(Info.SampleDataSize) / FMath::Max(1u, *Info.pAvgBytesPerSec);
	Words->SoundGroup = SOUNDGROUP_Voice;
	Words->QueueAudio(Info.SampleDataStart, Info.SampleDataSize);
	Who->Mouth.Read(reinterpret_cast<const int16*>(Info.SampleDataStart), Info.SampleDataSize / sizeof(int16), *Info.pChannels, *Info.pSamplesPerSec);
	Who->Mouth.Since = GetWorld()->GetRealTimeSeconds();
	Mouths.Add(Who, UGameplayStatics::SpawnSoundAttached(Words, Who->GetRootComponent(), NAME_None, FVector(0, 0, 68), EAttachLocation::KeepRelativeOffset, true, 1, 1, 0, Reach(2200)));
}

void UZwEar::Step(const AZwPerson* Who, bool bRuns)
{
	const FHitResult& Floor = Who->GetCharacterMovement()->CurrentFloor.HitResult;
	FString On;
	if (const UPrimitiveComponent* Below = Floor.GetComponent())
	{
		if (const UMaterialInterface* Skin = Below->GetMaterial(Floor.ElementIndex)) On = Skin->GetPathName();
	}
	for (const FZwGround& Each : Mission->Ground)
	{
		if (!Each.On.ContainsByPredicate([&](const FString& Word) { return Word.IsEmpty() || On.Contains(Word); })) continue;
		Play(FName((bRuns ? TEXT("run_") : TEXT("step_")) + Each.As), Who->GetActorLocation() - FVector(0, 0, 85));
		return;
	}
}

void UZwEar::TickComponent(float DeltaSeconds, ELevelTick Kind, FActorComponentTickFunction* Function)
{
	Super::TickComponent(DeltaSeconds, Kind, Function);
	const APlayerCameraManager* Eye = UGameplayStatics::GetPlayerCameraManager(this, 0);
	if (!Eye || !Mission) return;
	if ((LookIn -= DeltaSeconds) <= 0)
	{
		LookIn = 0.25f;
		FHitResult Roof;
		const FVector At = Eye->GetCameraLocation();
		bUnder = GetWorld()->LineTraceSingleByObjectType(Roof, At, At + FVector(0, 0, 900), FCollisionObjectQueryParams(ECC_WorldStatic));
	}
	Under = FMath::FInterpTo(Under, bUnder ? 1.f : 0.f, DeltaSeconds, 2.5f);
	for (int32 i = 0; i < Air.Num(); ++i) if (Air[i]) Air[i]->SetVolumeMultiplier(FMath::Lerp(1.f, Mission->Around[i].Inside / FMath::Max(0.01f, Mission->Around[i].Volume), Under));
}
