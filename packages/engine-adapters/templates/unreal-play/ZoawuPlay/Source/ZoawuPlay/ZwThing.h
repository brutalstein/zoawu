#pragma once
#include "GameFramework/Actor.h"
#include "ZwMission.h"
#include "ZwThing.generated.h"

class AZwGame;
class AZwPerson;

/** Whatever can be used: something to take, a door, a place to hide a body, a trap, a way out. */
UCLASS()
class AZwThing : public AActor
{
	GENERATED_BODY()
public:
	AZwThing();
	virtual void Tick(float DeltaSeconds) override;
	virtual void EndPlay(const EEndPlayReason::Type Reason) override;
	void Become(AZwGame* InGame, const FZwThingSpec& InSpec);

	/** What the hero can do with it now, or nothing. */
	FString Offer(const AZwPerson* Who, FString& Lacks) const;
	/** Takes a hand, and so has to be in reach of it. */
	bool IsHandled() const;
	/** Returns the seconds until the hand is on it. */
	float Use(AZwPerson* Who);
	FVector Middle() const;
	bool IsItem() const;

	FZwThingSpec Spec;
	int32 Inside = 0;
	bool bUsed = false, bOpen = false, bUnlocked = false;
	UPROPERTY() TObjectPtr<AZwPerson> Hider;

private:
	UPROPERTY() TObjectPtr<AZwGame> Game;
	UPROPERTY(VisibleAnywhere) TObjectPtr<UStaticMeshComponent> Shape;
	/** Goes with the hand that took it, and is gone when it has been put away. */
	void GoWith(AZwPerson* Who, float After);
	float Swing = 0, Side = 1, OpenFor = 0, LookIn = 0;
};
