#pragma once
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
class AZwHero : public AZwPerson
{
	GENERATED_BODY()
public:
	AZwHero();
	virtual void Tick(float DeltaSeconds) override;
	virtual void PossessedBy(AController* NewController) override;

	void Obey(const FZwWill& Will, float DeltaSeconds);
	bool Pistol(FZwThingSpec& Out) const;
	int32 Coins() const;

	/** When set, the tester plays and the keys rest. */
	bool bTester = false;
	bool bAims = false, bInstinct = false;
	UPROPERTY() TObjectPtr<AZwThing> Near;
	UPROPERTY() TObjectPtr<AZwPerson> Beside;
	UPROPERTY() TObjectPtr<AZwThing> HiddenIn;
	FString Offer, Lacks, OfferBody;
	FName Blend;
	UPROPERTY(VisibleAnywhere) TObjectPtr<USpringArmComponent> Arm;
	UPROPERTY(VisibleAnywhere) TObjectPtr<UCameraComponent> Eye;

private:
	FZwWill Keys() const;
	void Find();
	void Strike();
	void Toss();
	/** Whoever falls where no way leads back from, such as off a jetty, comes out where they last stood. */
	void ComeBack();

	float FindIn = 0, StepIn = 0, Kick = 0, Blocked = 0;
	double Busy = -1;
	FVector Footing = FVector::ZeroVector;
	float FootIn = 0;
	int32 Astray = 0;
};
