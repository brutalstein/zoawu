#pragma once
#include "AIController.h"
#include "ZwMind.generated.h"

class AZwGame;
class AZwPerson;

UENUM()
enum class EZwMood : uint8 { Routine, Wonder, Search, Warn, Fight, Flee, Down };

/** What somebody is busy with, what they see, and what they make of it. */
UCLASS()
class AZwMind : public AAIController
{
	GENERATED_BODY()
public:
	AZwMind(const FObjectInitializer& How);
	virtual void Tick(float DeltaSeconds) override;
	virtual void OnUnPossess() override;
	void Begin(AZwGame* InGame);

	void HearNoise(const FVector& At, FName What, AZwPerson* By);
	void Alarm(const FVector& At);
	/** Leaves the routine and goes to this spot. */
	void Send(FName Spot);
	void WentDown();
	void CameBack();
	bool Sees(const FVector& Point, const AActor* Of, float Far) const;

	EZwMood Mood = EZwMood::Routine;
	/** 0 nothing, 1 is sure. */
	float Notice = 0;
	bool RunsTo(const FVector& Where) const { return Mood == EZwMood::Flee && FVector::Dist(Interest, Where) < 150; }
	FName Why;
	/** The floor beside the seat that they go to, and which seat that is. */
	FVector SeatWay = FVector::ZeroVector;
	/** Where a bodyguard stands beside their charge, and when that is looked at again. */
	FVector Flank = FVector::ZeroVector;
	double FlankIn = 0;
	FName SeatOf;
	FName AtSpot;
	double Arrived = -1;
	/** When this hand may fire again. */
	double ShotIn = 0;

private:
	void Look(float DeltaSeconds);
	void Live(float DeltaSeconds);
	void Sure();
	void Turn(EZwMood To);
	bool Go(const FVector& Where, float Speed, float Near = 60, const AZwPerson* Moving = nullptr);
	void Face(const FVector& Where, float DeltaSeconds);

	UPROPERTY() TObjectPtr<AZwGame> Game;
	UPROPERTY() TObjectPtr<AZwPerson> Me;
	TWeakObjectPtr<AZwPerson> Charge;
	const struct FZwSpot* StopSpot = nullptr;
	FName StopName, WarnWhy;
	int32 Stop = 0;
	bool bThere = false, bSent = false, bFailed = false, bCharged = false, bClear = true;
	/** The nearest floor where the hero may be, how near he came to it, and when that is looked at again. */
	FVector WayOut = FVector::ZeroVector;
	double OutFar = 0, OutIn = 0;
	bool bLeaves = false;
	/** Finds the way out of a private place, and tells whether the hero is on it. */
	void ShowOut();
	bool Leaves();
	/** Whoever lies here and is seen to. */
	TWeakObjectPtr<AZwPerson> Tends;
	float LookIn = 0, LookStep = 0.15f, Left = 0, Since = 0, Lost = 0, Patience = 0, WarnRate = 0;
	FVector Interest = FVector::ZeroVector, LastSeen = FVector::ZeroVector, Goal = FVector::ZeroVector;
	/** Where it last got on, and since when: whoever stands in the way must not hold a whole house up. */
	FVector Mark = FVector::ZeroVector;
	double MarkedAt = 0;
	TWeakObjectPtr<const AZwPerson> Following;
	double WayIn = 0;
	int32 Held = 0;
	/** Until when they walk without the crowd: two who both give way in a door stand there for ever. */
	double Alone = -1;
	bool bAlone = false;
	/** Whoever cannot get on goes on from the next corner of the way, when nobody sees it. */
	void GetOn();
	/** Stands them on this floor. False where there is no room for them. */
	bool Put(const FVector& Floor);
};
