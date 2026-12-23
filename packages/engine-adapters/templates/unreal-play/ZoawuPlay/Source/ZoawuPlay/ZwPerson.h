#pragma once
#include "GameFramework/Character.h"
#include "ZwFace.h"
#include "ZwMission.h"
#include "ZwPerson.generated.h"

class AZwGame;
class UZwAnim;
class UStaticMeshComponent;

/** Anybody in the mission: who they are, what they wear, what they hold, and whether they still stand. */
UCLASS()
class AZwPerson : public ACharacter
{
	GENERATED_BODY()
public:
	AZwPerson();
	virtual void Tick(float DeltaSeconds) override;

	void Become(AZwGame* InGame, const FZwPersonSpec& InSpec);
	/** Puts on a body: parts of a collection, a blueprint such as a MetaHuman, or a skeletal mesh. */
	void Wear(const FString& Path, const FZwDress& Dress, FLinearColor Tint);

	USkeletalMeshComponent* Body() const;
	UZwAnim* Anim() const;
	FVector Eyes() const;
	FVector Chest() const;
	float Do(FName Act, float Rate = 1);

	void Hurt(float Amount, AZwPerson* By, const FVector& Push, FName Bone);
	/** Unconscious or dead. An accident is nobody's crime. */
	void Fall(bool bKilled, bool bAccident, const FVector& Push = FVector::ZeroVector, FName Bone = NAME_None);
	void WakeUp();
	void Hide();
	bool IsUp() const { return !bDead && !bOut; }

	void Draw(bool bShow);
	bool Shoot(const FVector& From, const FVector& Towards, bool bSilenced);
	/** Slips past whoever stands close by, until PassedBy finds nobody there. */
	void PassBy();
	void PassedBy();
	void Say(const FString& Text, const FString& Voice = FString());
	/** What this one calls out at such an event, if anything. */
	void Bark(FName Of);

	FZwPersonSpec Spec;
	FName Outfit;
	TArray<FName> Has;
	float Health = 100;
	int32 Rounds = 12;
	bool bDead = false, bOut = false, bByAccident = false, bFound = false, bHidden = false, bStripped = false, bDrawn = false;
	double LastShot = -10, LastHurt = -10;
	FZwMouth Mouth;

	UPROPERTY() TObjectPtr<AZwGame> Game;
	UPROPERTY() TObjectPtr<AActor> Skin;
	UPROPERTY(VisibleAnywhere) TObjectPtr<USkeletalMeshComponent> Held;

protected:
	AActor* PutOn(UClass* Class);
	void Limp();
	/** Goes up a low edge that is in the way: a deck, a wall to sit on. */
	void Climb(float DeltaSeconds);
	void Steps(float DeltaSeconds);
	/** Puts the pistol where the clips expect it, on a hand that has no place for it too. */
	void Hold();
	TArray<TWeakObjectPtr<AZwPerson>> Passing;
	float Climbing = -1, HeldUp = 0;
	FVector ClimbFrom, ClimbTo;
	float Gone = 0;
	bool bLimp = false;
	float LimpIn = -1;
	FVector Shove = FVector::ZeroVector;
	FName ShoveAt;
};
