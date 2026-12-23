#pragma once
#include "GameFramework/Actor.h"
#include "ZwTester.generated.h"

class AZwGame;

/**
 * Plays the mission by itself with the keys that a person has, and writes down what it met. Started with -ZwTest.
 * -ZwWay=<story>: does that opportunity step by step. -ZwGhost: nobody minds, so that only the way itself is tried.
 * -ZwFast=<n>: time goes faster.
 */
UCLASS()
class AZwTester : public AActor
{
	GENERATED_BODY()
public:
	AZwTester();
	void Begin(AZwGame* InGame);
	virtual void Tick(float DeltaSeconds) override;

private:
	void Survey();
	TArray<FVector> WayTo(const FVector& Point) const;
	bool Walk(const FVector& To, float Near, struct FZwWill& Will);
	/** One picture's worth of work on making a fact true. */
	void Pursue(const FString& Fact, struct FZwWill& Will);
	/** Nobody does what is forbidden while somebody looks: a player waits for the moment. */
	bool IsWatched(float From = 3200) const;
	void GoAndUse(class AZwThing* Thing, struct FZwWill& Will);
	void BringDown(class AZwPerson* Who, struct FZwWill& Will);
	bool Turn(const FVector& At, struct FZwWill& Will) const;
	void Note(const FString& Text) const;
	void Picture(const TCHAR* Name) const;
	void Stop(const FString& Why);

	UPROPERTY() TObjectPtr<AZwGame> Game;
	/** What has to become true, the last one first. */
	TArray<FString> Plan;
	TArray<FVector> Way;
	FVector Goal = FVector::ZeroVector, Stuck = FVector::ZeroVector;
	int32 At = 0, Shots = 0;
	float Since = 0, StuckFor = 0, Waited = 0, PictureIn = 6, Alive = 0, On = 0;
	bool bEnded = false, bSurveyed = false;
};
