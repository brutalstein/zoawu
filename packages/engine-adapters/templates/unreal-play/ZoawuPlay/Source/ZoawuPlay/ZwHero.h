#pragma once
#include "Navigation/CrowdAgentInterface.h"
#include "ZwPerson.h"
#include "ZwHero.generated.h"

class UCameraComponent;
class USpringArmComponent;
class AZwThing;

/** What the player wants, from a keyboard, a pad or the tester. */
struct FZwWill
{
	FVector2D Move = FVector2D::ZeroVector, Look = FVector2D::ZeroVector;
	bool bRun = false, bAim = false, bInstinct = false;
	bool bFire = false, bUse = false, bTake = false, bSneak = false, bWeapon = false, bDrag = false, bCoin = false, bReload = false, bStory = false, bAgain = false, bPause = false;
};

UCLASS()
class AZwHero : public AZwPerson, public ICrowdAgentInterface
{
	GENERATED_BODY()
public:
	AZwHero();
	virtual void Tick(float DeltaSeconds) override;
	virtual void PossessedBy(AController* NewController) override;
	virtual void UnPossessed() override;
	virtual void EndPlay(const EEndPlayReason::Type Reason) override;
	// People make way for the player as they do for each other.
	virtual FVector GetCrowdAgentLocation() const override { return GetActorLocation(); }
	virtual FVector GetCrowdAgentVelocity() const override { return GetVelocity(); }
	virtual void GetCrowdAgentCollisions(float& Radius, float& Half) const override;
	virtual float GetCrowdAgentMaxSpeed() const override;

	/** Leaves out what has no body and hangs between the lens and the hero, such as leaves. */
	virtual void CalcCamera(float DeltaSeconds, struct FMinimalViewInfo& View) override;
	void Obey(const FZwWill& Will, float DeltaSeconds);
	bool Pistol(FZwThingSpec& Out) const;
	int32 Coins() const;

	/** When set, the tester plays and the keys rest. */
	bool bTester = false;
	bool bInstinct = false;
	UPROPERTY() TObjectPtr<AZwThing> Near;
	UPROPERTY() TObjectPtr<AZwPerson> Beside;
	UPROPERTY() TObjectPtr<AZwThing> HiddenIn;
	FString Offer, Lacks, OfferBody;
	FName Blend;
	UPROPERTY(VisibleAnywhere) TObjectPtr<USpringArmComponent> Arm;
	UPROPERTY(VisibleAnywhere) TObjectPtr<UCameraComponent> Eye;

protected:
	virtual void Choose() override;

private:
	FZwWill Keys() const;
	/** Goes the last steps to a thing by themselves, so that the hand can be on it. */
	bool Approach(float DeltaSeconds);
	/** Goes behind the head of whoever is to be dragged. True once the hands can take hold. */
	bool Fetch(float DeltaSeconds);
	/** Seconds since the body was to be dragged, and since the hands have it. */
	float FetchFor = 0, HoldsFor = -1;
	UPROPERTY() TObjectPtr<AZwThing> Wanted;
	float WantedFor = 0;
	FVector Facing = FVector::ZeroVector;
	void Find();
	void Strike();
	void Finish();
	void Toss();
	/** Whoever falls where no way leads back from, such as off a jetty, comes out where they last stood. */
	void ComeBack();

	/** How far before the lens the picture begins. */
	float Begins = 10;
	FVector LensAt = FVector::ZeroVector;
	FRotator LensTurn = FRotator::ZeroRotator;
	float LensFar = -1, LensFree = 10, LensIn = 0;
	float FindIn = 0, StepIn = 0, Kick = 0, Blocked = 0;
	double Busy = -1;
	/** When the new magazine is in. */
	double Loaded = 0;
	FVector Footing = FVector::ZeroVector;
	float FootIn = 0;
	/** For how long they have walked without getting on. */
	float Pushing = 0;
	int32 Astray = 0;
};
