#pragma once
#include "Animation/AnimInstance.h"
#include "Animation/AnimInstanceProxy.h"
#include "AnimNodes/AnimNode_CopyPoseFromMesh.h"
#include "ZwFace.generated.h"

class AZwPerson;

/** What a mouth does while a recording plays: how open it is and how wide or round, in steps of a fiftieth of a second. */
struct FZwMouth
{
	static constexpr float Every = 0.02f;
	/** X is open, 0 to 1. Y is the shape, from -1 for round to 1 for wide. */
	TArray<FVector2f> Steps;
	double Since = 0;

	/** Reads the shapes out of the sound itself, so any language and any voice will do. */
	void Read(const int16* Samples, int32 Count, int32 Channels, int32 Rate);
	FVector2f At(double Now) const;
};

struct FZwFaceProxy : public FAnimInstanceProxy
{
	explicit FZwFaceProxy(UAnimInstance* Instance);
	virtual void PreUpdate(UAnimInstance* Instance, float DeltaSeconds) override;
	virtual bool Evaluate(FPoseContext& Output) override;
	virtual FAnimNode_Base* GetCustomRootNode() override { return &Follow; }
	virtual void GetCustomNodes(TArray<FAnimNode_Base*>& Nodes) override { Nodes.Add(&Follow); }

	FAnimNode_CopyPoseFromMesh Follow;
	TArray<TPair<FName, float>> Curves;
};

/** Keeps a MetaHuman's head on its body, and moves the face: lips with the voice, blinks, and eyes that never stand quite still. */
UCLASS(Transient)
class UZwFace : public UAnimInstance
{
	GENERATED_BODY()
public:
	virtual void NativeUpdateAnimation(float DeltaSeconds) override;
	virtual FAnimInstanceProxy* CreateAnimInstanceProxy() override { return new FZwFaceProxy(this); }

	UPROPERTY() TObjectPtr<AZwPerson> Of;

private:
	friend struct FZwFaceProxy;
	float Open = 0, Shape = 0, Lids = 0, BlinkIn = 1, LookIn = 0;
	FVector2f Look = FVector2f::ZeroVector, LookTo = FVector2f::ZeroVector;
	bool bShown = false;
};
