#pragma once
#include "Components/ActorComponent.h"
#include "ZwMission.h"
#include "ZwEar.generated.h"

class AZwPerson;
class UAudioComponent;
class USoundAttenuation;
class USoundBase;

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
	/** A recording that lies next to the mission, from the mouth of whoever says it. They say one thing at a time. */
	void Speak(const FString& File, AZwPerson* Who);
	void Step(const AZwPerson* Who, bool bRuns);
	virtual void TickComponent(float DeltaSeconds, ELevelTick Kind, FActorComponentTickFunction* Function) override;

private:
	USoundBase* Load(const FString& Path);
	/** Sound that comes from somewhere, is dull behind a wall, and is gone at this distance. */
	USoundAttenuation* Reach(float Far);

	TSharedPtr<FZwMission> Mission;
	UPROPERTY() TMap<FString, TObjectPtr<USoundBase>> Loaded;
	UPROPERTY() TMap<int32, TObjectPtr<USoundAttenuation>> Reaches;
	UPROPERTY() TArray<TObjectPtr<UAudioComponent>> Air;
	UPROPERTY() TMap<TObjectPtr<AZwPerson>, TObjectPtr<UAudioComponent>> Mouths;
	float Under = 0, LookIn = 0;
	bool bUnder = false;
};
