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
	virtual void EndPlay(const EEndPlayReason::Type Reason) override;

	void Become(AZwGame* InGame, const FZwPersonSpec& InSpec);
	/** Puts on a body: parts of a collection, a blueprint such as a MetaHuman, or a skeletal mesh. */
	void Wear(const FString& Path, const FZwDress& Dress, FLinearColor Tint);
	/** Brings body and face to the current pose at once, after a teleport, cut or change of clothes. */
	void RefreshPose();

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

	/** Takes the weapon out or puts it away, with the hand that does it. */
	void Draw(bool bShow);
	/** Holds the weapon out, or lets it hang. */
	void Aim(bool bOut);
	/** Does something to a thing with the hand on it. Returns the seconds until the hand is there. */
	float Handle(FName Act, const FVector& At);
	bool Shoot(const FVector& From, const FVector& Towards, bool bSilenced);
	/** Slips past whoever stands close by, until PassedBy finds nobody there. */
	void PassBy();
	void PassedBy();
	/** Goes the last bit on to a seat, where no way leads, or off it again. */
	void Settle(const FVector& Floor, float Yaw, bool bSeat);
	bool IsSettling() const { return Settling >= 0; }
	bool bSeated = false;
	/** The nearest floor to a place from which the whole land can be reached, and not a table top or the gap below it. */
	FVector WayNear(const FVector& Floor, bool* bOk = nullptr) const;
	/** Whether the whole land can be reached from here. */
	bool HasWay(const FVector& Floor) const;
	void Say(const FString& Text, const FString& Voice = FString());
	/** What this one calls out at such an event, if anything. */
	void Bark(FName Of);

	FZwPersonSpec Spec;
	FName Outfit;
	TArray<FName> Has;
	float Health = 100;
	int32 Rounds = 12;
	bool bAims = false;
	/** Speaks until then: whoever is near looks. */
	double Speaks = -1;
	bool bDead = false, bOut = false, bByAccident = false, bFound = false, bHidden = false, bStripped = false, bDrawn = false;
	double LastShot = -10, LastHurt = -10;
	FZwMouth Mouth;

	UPROPERTY() TObjectPtr<AZwGame> Game;
	UPROPERTY() TObjectPtr<AActor> Skin;
	/** Found once for each set of clothes: it is asked for all the time. */
	mutable TWeakObjectPtr<USkeletalMeshComponent> Frame;
	TWeakObjectPtr<USkeletalMeshComponent> HeadPart;
	/** Who is far away moves in fewer steps, with the frames between filled in. A body that falls needs each one. */
	void Spare(bool bMay);
	UPROPERTY(VisibleAnywhere) TObjectPtr<USkeletalMeshComponent> Held;
	/** What an act needs in the hand: a glass, a phone. */
	UPROPERTY(VisibleAnywhere) TObjectPtr<UStaticMeshComponent> Prop;

protected:
	/** Chooses what is worth a look. Sets Watched or Glance, and for how long. */
	virtual void Choose();
	/** Somebody near who speaks, or who is simply there. */
	AZwPerson* Company(float Within, bool bSpeaks) const;
	void Attend(float DeltaSeconds);
	TWeakObjectPtr<AZwPerson> Watched;
	FVector Glance = FVector::ZeroVector;
	float GlanceIn = 0, Interest = 0, ShowIn = -1, Stood = 0;
	AActor* PutOn(UClass* Class);
	void Limp();
	/** Tells once how a body came to rest: how far over the floor, how much longer its limbs got, how fast it still is. */
	void Lie(float DeltaSeconds);
	float Lengths() const;
	float LiesFor = -1, Bones = 0;
	/** Goes up a low edge that is in the way: a deck, a wall to sit on. */
	void Climb(float DeltaSeconds);
	void Steps(float DeltaSeconds);
	/** Puts the pistol where the clips expect it, on a hand that has no place for it too. */
	void Hold();
	TArray<TWeakObjectPtr<AZwPerson>> Passing;
	float Climbing = -1, HeldUp = 0;
	float Perched = -1, FallZ = 0;
	float Settling = -1, SettleYaw = 0, SettleSeconds = 1;
	bool bToSeat = false;
	/** Degrees in a second, walking and running. */
	float TurnsSlow = 230, TurnsFast = 480;
	FVector ClimbFrom, ClimbTo;
	float Gone = 0;
	bool bLimp = false;
	float LimpIn = -1;
	FVector Shove = FVector::ZeroVector;
	FName ShoveAt;
};
