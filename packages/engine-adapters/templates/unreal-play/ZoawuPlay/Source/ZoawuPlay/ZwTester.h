#pragma once
#include "GameFramework/Actor.h"
#include "ZwBody.h"
#include "ZwLaws.h"
#include "ZwTester.generated.h"

class AZwGame;

/**
 * Plays the mission by itself with the keys that a person has, and writes down what it met. Started with -ZwTest.
 * -ZwWay=<story>: does that opportunity step by step. -ZwGhost: nobody minds, so that only the way itself is tried.
 * -ZwFast=<n>: time goes faster.
 * -ZwBody: plays nothing, but puts a body through all that it does, from walking to holding a weapon, and takes a picture of every other frame.
 * -ZwFaces: plays nothing, but goes from face to face and takes pictures while each one speaks.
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
	void Portrait(float DeltaSeconds);
	/** One frame of a body at work. */
	void Show(float DeltaSeconds);
	/** Writes down how long a frame took, but for those that a picture was taken in. */
	void Clock();
	/** How well everybody moved so far, and how smoothly it was drawn. */
	void Measure() const;
	void Look(const FVector& From, const FVector& To);
	TArray<FVector> WayTo(const FVector& Point) const;
	bool Walk(const FVector& To, float Near, struct FZwWill& Will);
	/** One picture's worth of work on making a fact true. */
	void Pursue(const FString& Fact, struct FZwWill& Will);
	/** Somebody who knows these clothes stands on this way, not far ahead. */
	bool IsBarred(const TArray<FVector>& Path, int32 From = 1) const;
	/** It leads through a door that the hero has no key for. */
	bool IsLocked(const TArray<FVector>& Path) const;
	/** Nobody does what is forbidden while somebody looks: a player waits for the moment. */
	bool IsWatched(float From = 3200, const class AZwPerson* Victim = nullptr) const;
	/** Nor while somebody is so near that they need only turn round. */
	bool IsAlone(float Within, const class AZwPerson* With = nullptr) const;
	/** Gets out of sight of whoever grows suspicious, and waits there until they have calmed down. */
	bool Evade(float DeltaSeconds, struct FZwWill& Will);
	void GoAndUse(class AZwThing* Thing, struct FZwWill& Will);
	void BringDown(class AZwPerson* Who, struct FZwWill& Will);
	bool Turn(const FVector& At, struct FZwWill& Will) const;
	void Note(const FString& Text) const;
	void Picture(const TCHAR* Name);
	void Stop(const FString& Why);

	UPROPERTY() TObjectPtr<AZwGame> Game;
	/** What has to become true, the last one first. */
	TArray<FString> Plan;
	TArray<FVector> Way;
	FVector Goal = FVector::ZeroVector, Stuck = FVector::ZeroVector, Refuge = FVector::ZeroVector, Wanted = FVector::ZeroVector;
	/** Where there is nothing to do but wait. */
	FVector Post = FVector::ZeroVector;
	int32 At = 0, Shots = 0;
	/** From which side the thing is tried: at first the nearest. */
	int32 Side = 0;
	float Since = 0, StuckFor = 0, Waited = 0, Halted = 0, Fumbled = 0, PictureIn = 6, Alive = 0, On = 0, Hiding = 0, Aside = 0, Fast = 1;
	FVector2D AsideTo = FVector2D::ZeroVector;
	/** Milliseconds of every frame, and all together of the game, of drawing and of the graphics card. */
	TArray<float> Frames;
	double Last = 0, Works[3] = {};
	int32 Pictured = 0;
	int32 Evaded = 0, Sitter = -1;
	/** How often each of them made it turn back, on the way to what it does now. */
	TMap<FName, int32> TurnedBy;
	UPROPERTY() TObjectPtr<class ACameraActor> Lens;
	/** The scene that is shown, its seconds, and where the lens stands beside whoever is in it. */
	int32 Scene = -1, Frame = 0;
	float Played = 0;
	FZwGauge Known;
	FZwLaws Laws;
	FVector Beside = FVector::ZeroVector, Stage = FVector::ZeroVector;
	TArray<TWeakObjectPtr<class AZwPerson>> Others;
	bool bFaces = false, bBody = false, bWaits = false, bEnded = false, bSurveyed = false, bShut = false, bRested = false, bBarred = false, bWatched = false;
	/** When it is asked again whether a locked door, a witness or a barred way is ahead. */
	float AskIn = 0, PeekIn = 0, WatchIn = 0;
	TWeakObjectPtr<class AZwPerson> WatchedFor;
};
