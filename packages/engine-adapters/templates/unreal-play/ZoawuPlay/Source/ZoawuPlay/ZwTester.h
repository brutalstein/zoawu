#pragma once
#include "GameFramework/Actor.h"
#include "ZwTester.generated.h"

class AZwGame;

/** Plays the mission by itself with the keys that a person has, and writes down what it met. Started with -ZwTest. */
UCLASS()
class AZwTester : public AActor
{
	GENERATED_BODY()
public:
	AZwTester();
	void Begin(AZwGame* InGame);
	virtual void Tick(float DeltaSeconds) override;

private:
	bool Walk(const FVector& To, float Near, struct FZwWill& Will);
	void Note(const FString& Text) const;
	void Picture(const TCHAR* Name) const;

	UPROPERTY() TObjectPtr<AZwGame> Game;
	TArray<FVector> Way;
	FVector Goal = FVector::ZeroVector, Stuck = FVector::ZeroVector;
	int32 At = 0, Shots = 0;
	float Since = 0, StuckFor = 0, PictureIn = 6, Alive = 0;
	bool bEnded = false;
};
