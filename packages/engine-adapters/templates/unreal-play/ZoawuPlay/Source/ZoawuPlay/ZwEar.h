#pragma once
#include "Async/Future.h"
#include "Components/ActorComponent.h"
#include "Sound/SoundWaveProcedural.h"
#include "ZwMission.h"
#include "ZwEar.generated.h"

class AZwPerson;
class UAudioComponent;
class UMaterialInterface;
class USoundAttenuation;
class USoundBase;

UCLASS()
class UZwScoreWave : public USoundWaveProcedural
{
	GENERATED_BODY()
public:
	UZwScoreWave(const FObjectInitializer& Init) : Super(Init) {}
	TSharedPtr<const TArray<uint8>, ESPMode::ThreadSafe> PCM;
	virtual ISoundGeneratorPtr CreateSoundGenerator(const FSoundGeneratorInitParams& Params) override;
};

/** Everything that is heard: sounds by their names, steps by what is walked on, and the air of the place. */
UCLASS()
class UZwEar : public UActorComponent
{
	GENERATED_BODY()
public:
	UZwEar();
	void Begin(TSharedPtr<FZwMission> InMission);
	/** By its name in the mission, or by its asset. */
	void Play(FName Name, const FVector& At);
	/** A sound that lies next to the mission, heard as far as the named one that it stands for. False when it is not there. */
	bool PlayFile(const FString& File, FName For, const FVector& At);
	/** A recording that lies next to the mission, from the mouth of whoever says it. They say one thing at a time. */
	void Speak(const FString& File, AZwPerson* Who);
	void Silence(AZwPerson* Who);
	void Step(const AZwPerson* Who, bool bRuns);
	void EndMusic(bool bWon);
	virtual void EndPlay(const EEndPlayReason::Type Reason) override;
	virtual void TickComponent(float DeltaSeconds, ELevelTick Kind, FActorComponentTickFunction* Function) override;

private:
	USoundBase* Load(const FString& Path);
	/** Sound that comes from somewhere, is dull behind a wall, and is gone at this distance. */
	USoundAttenuation* Reach(float Far);
	void Score(float Seconds, const FVector& Eye, bool bLook);
	void ChangeMusic(int32 To, TArray<uint8>&& PCM);

	TSharedPtr<FZwMission> Mission;
	UPROPERTY() TMap<FString, TObjectPtr<USoundBase>> Loaded;
	UPROPERTY() TMap<int32, TObjectPtr<USoundAttenuation>> Reaches;
	UPROPERTY() TArray<TObjectPtr<UAudioComponent>> Air;
	UPROPERTY() TMap<TObjectPtr<AZwPerson>, TObjectPtr<UAudioComponent>> Mouths;
	UPROPERTY() TObjectPtr<UAudioComponent> Song;
	UPROPERTY() TObjectPtr<UAudioComponent> LastSong;
	TFuture<TArray<uint8>> MusicRead;
	TSet<int32> Unreadable;
	int32 State = -1, Candidate = -1, Ending = -1, Playing = -1, Reading = -1;
	float Held = 0, Cross = 1, LastGain = 0, Duck = 1;
	TArray<TPair<FName, FName>> GroundNames;
	TMap<TWeakObjectPtr<const UMaterialInterface>, int32> GroundCache;
	float MaxStepFar = 2500.f;
	float Under = 0, LookIn = 0;
	bool bUnder = false;
};
