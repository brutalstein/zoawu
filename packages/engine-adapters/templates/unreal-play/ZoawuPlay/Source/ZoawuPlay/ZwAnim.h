#pragma once
#include "Animation/AnimInstance.h"
#include "Animation/AnimInstanceProxy.h"
#include "ZwBody.h"
#include "ZwMission.h"
#include "ZwAnim.generated.h"

class UAnimSequence;
class UStaticMesh;

struct FZwStride
{
	/** cm that a pair of steps covers. */
	float Covers = 0;
	/** Pairs of steps in the clip, and where in it the left foot is highest, 0 to 1. */
	int32 Times = 1;
	float Starts = 0;
};

/** The clips of one way to carry yourself, with the speed that each was recorded at. */
USTRUCT()
struct FZwGait
{
	GENERATED_BODY()
	UPROPERTY() TArray<TObjectPtr<UAnimSequence>> Idle;
	UPROPERTY() TArray<TObjectPtr<UAnimSequence>> Breaks;
	UPROPERTY() TArray<TObjectPtr<UAnimSequence>> Walk;
	UPROPERTY() TArray<TObjectPtr<UAnimSequence>> Jog;
	float WalkSpeed = 0, JogSpeed = 0;
	TArray<FZwStride> WalkStrides, JogStrides;
	/** Both hands are on what is held: the left one in this place beside the right one. */
	bool bGrips = false;
	FTransform Grip;
	FVector Barrel = FVector::ZeroVector;
};

USTRUCT()
struct FZwClip
{
	GENERATED_BODY()
	UPROPERTY() TObjectPtr<UAnimSequence> Sequence;
	UPROPERTY() TObjectPtr<UStaticMesh> Held;
	UPROPERTY() TArray<TObjectPtr<UAnimSequence>> Or;
	bool bLoop = false, bUpper = false, bSeat = false, bBack = false;
	/** What is held, beside the right hand. */
	FTransform Hold;
};

/** All clips of a mission, loaded once and shared by everybody in it. */
UCLASS()
class UZwClips : public UObject
{
	GENERATED_BODY()
public:
	void Load(const FZwMoves& Moves);
	UPROPERTY() TMap<FName, FZwGait> Ways;
	UPROPERTY() TMap<FName, FZwClip> Acts;
};

struct FZwLayer
{
	const UAnimSequence* Sequence = nullptr;
	float Time = 0, Weight = 0;
	bool bUpper = false;
	/** The chest is as upright as in the clip, whatever the hips do. */
	bool bLevel = false;
};

struct FZwAnimProxy : public FAnimInstanceProxy
{
	using FAnimInstanceProxy::FAnimInstanceProxy;
	virtual void PreUpdate(UAnimInstance* Instance, float DeltaSeconds) override;
	virtual bool Evaluate(FPoseContext& Output) override;

	TArray<FZwLayer, TInlineAllocator<8>> Steps, Over;
	FZwLayer Fingers;
	/** How far both hands close by themselves when they do nothing. Clips leave them open, as nobody's are. */
	float Loose = 0;
	FZwSense Sense;
	FZwBody Body;
	FCompactPoseBoneIndex SpineBone = FCompactPoseBoneIndex(INDEX_NONE);
	TBitArray<> SpineMask, HandLMask, HandRMask;
	uint16 MaskSerial = 0;
};

/**
 * Moves a body straight from clips: eight directions, two speeds, and acts on top. It needs no animation blueprint,
 * so any set of clips for the same skeleton can be named in the mission. FZwBody makes them fit the place.
 */
UCLASS(Transient)
class UZwAnim : public UAnimInstance
{
	GENERATED_BODY()
public:
	virtual void NativeUpdateAnimation(float DeltaSeconds) override;
	virtual FAnimInstanceProxy* CreateAnimInstanceProxy() override { return new FZwAnimProxy(this); }

	/** Blends to an act. None ends it. Returns its seconds. */
	float Act(FName Name, float Rate = 1);
	bool IsActing() const { return Playing.Num() > 0 && Playing.Last().Target > 0; }
	FName Acting() const { return IsActing() ? Playing.Last().Name : NAME_None; }

	/** The hand goes to a place and comes back within these seconds. 0 is the left one. */
	void ReachFor(int32 Hand, const FVector& At, float Seconds);
	/** The hand stays there until it is let go. Call it in every frame. */
	void Keep(int32 Hand, const FVector& At);
	const FZwClip* Holding() const { return IsActing() && Playing.Last().Clip.Held ? &Playing.Last().Clip : nullptr; }
	bool IsSeen() const { return bSeen; }
	const FZwGauge& Gauge();

	UPROPERTY() TObjectPtr<UZwClips> Clips;
	/** Whose legs these are. A body of several parts is an actor of its own. */
	UPROPERTY() TObjectPtr<APawn> Walker;
	FName Way = TEXT("unarmed");
	/** Degrees that the chest leans up or down to aim. */
	float Pitch = 0;
	/** What the head turns to, and how much. */
	FVector LookAt = FVector::ZeroVector;
	float Look = 0;
	/** On their feet, and not lifted by anything. */
	bool bStands = true;
	/** Sits, whatever the arms do. */
	bool bSits = false;
	/** Near enough to the eye that fingers are seen. */
	bool bClose = true;
	/** A weapon is in the hand, and is it held out. */
	bool bArmed = false, bAims = false;
	float Nature = FMath::FRand();
	/** Degrees that the eyes go further than the head. */
	FVector2f Eyes = FVector2f::ZeroVector;

private:
	friend struct FZwAnimProxy;
	struct FPlaying
	{
		FName Name;
		FZwClip Clip;
		float Time = 0, Weight = 0, Target = 1, Rate = 1;
	};
	void Choose(FPlaying& To, const FZwClip& From) const;
	/** How somebody stands: one clip goes over into the next, and nobody begins where another does. */
	struct FStanding
	{
		const UAnimSequence* Is = nullptr;
		const UAnimSequence* Was = nullptr;
		float Time = 0, WasTime = 0, Into = 1, Over = 1.1f, Stays = 0;
		bool bBreak = false;
	};
	FStanding Standing, Left;
	void Stand(FStanding& My, const FZwGait& From, float Moving, float DeltaSeconds) const;
	void Gait(const FZwGait& From, FStanding& My, float Share, float DeltaSeconds);
	void Feel(float DeltaSeconds);
	/** The clip of sitting, of this one's own choice. */
	FPlaying Seat;
	struct FArm
	{
		FVector At = FVector::ZeroVector;
		float Since = 0, Seconds = 0, Weight = 0;
		bool bKept = false, bActs = false;
	};
	FArm Arms[2];
	FZwSense Sense;
	FZwGauge Sum;
	float Lowered = 0, Gripping = 0, Out = 0;
	FVector SeatFrom = FVector::ZeroVector;
	float SeatHigh = 0, SeatFor = 0;
	bool bSeat = false, bSeen = true;

	TArray<FPlaying> Playing;
	TArray<FZwLayer, TInlineAllocator<8>> Steps;
	FVector2f Going = FVector2f::ZeroVector;
	/** Pairs of steps gone since the beginning. */
	double Phase = 0;
	/** How much of the way goes in each of eight directions, from ahead to the right. */
	float Toward[8] = { 1, 0, 0, 0, 0, 0, 0, 0 };
	float Stride = 0, Change = 1;
	FName Before, Now;
};
