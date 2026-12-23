#pragma once
#include "Animation/AnimInstance.h"
#include "Animation/AnimInstanceProxy.h"
#include "ZwMission.h"
#include "ZwAnim.generated.h"

class UAnimSequence;

/** The clips of one way to carry yourself, with the speed that each was recorded at. */
USTRUCT()
struct FZwGait
{
	GENERATED_BODY()
	UPROPERTY() TObjectPtr<UAnimSequence> Idle;
	UPROPERTY() TArray<TObjectPtr<UAnimSequence>> Walk;
	UPROPERTY() TArray<TObjectPtr<UAnimSequence>> Jog;
	float WalkSpeed = 0, JogSpeed = 0;
};

USTRUCT()
struct FZwClip
{
	GENERATED_BODY()
	UPROPERTY() TObjectPtr<UAnimSequence> Sequence;
	bool bLoop = false, bUpper = false;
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
};

struct FZwAnimProxy : public FAnimInstanceProxy
{
	using FAnimInstanceProxy::FAnimInstanceProxy;
	virtual void PreUpdate(UAnimInstance* Instance, float DeltaSeconds) override;
	virtual bool Evaluate(FPoseContext& Output) override;

	TArray<FZwLayer, TInlineAllocator<8>> Steps, Over;
	float Pitch = 0;
};

/**
 * Moves a body straight from clips: eight directions, two speeds, and acts on top. It needs no animation blueprint,
 * so any set of clips for the same skeleton can be named in the mission.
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

	UPROPERTY() TObjectPtr<UZwClips> Clips;
	/** Whose legs these are. A body of several parts is an actor of its own. */
	UPROPERTY() TObjectPtr<APawn> Walker;
	FName Way = TEXT("unarmed");
	/** Degrees that the chest leans up or down to aim. */
	float Pitch = 0;

private:
	friend struct FZwAnimProxy;
	struct FPlaying
	{
		FName Name;
		FZwClip Clip;
		float Time = 0, Weight = 0, Target = 1, Rate = 1;
	};
	void Gait(const FZwGait& From, float Share, float DeltaSeconds);

	TArray<FPlaying> Playing;
	TArray<FZwLayer, TInlineAllocator<8>> Steps;
	FVector2f Going = FVector2f::ZeroVector;
	float Phase = 0, IdleTime = 0, Change = 1;
	FName Before, Now;
};
