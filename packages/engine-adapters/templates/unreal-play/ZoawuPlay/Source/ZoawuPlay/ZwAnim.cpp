#include "ZwAnim.h"
#include "Animation/AnimSequence.h"
#include "AnimationRuntime.h"
#include "GameFramework/Pawn.h"
#include "Engine/SkeletalMesh.h"

namespace
{
	UAnimSequence* Clip(const FString& Path)
	{
		return Path.IsEmpty() ? nullptr : LoadObject<UAnimSequence>(nullptr, *Path);
	}

	/** cm in a second that the feet of a clip walk, by the way its root goes. */
	float SpeedOf(const UAnimSequence* Sequence, float Otherwise)
	{
		if (!Sequence || Sequence->GetPlayLength() <= 0) return Otherwise;
		const FTransform Way = Sequence->ExtractRootMotionFromRange(0, Sequence->GetPlayLength(), FAnimExtractContext());
		const float Speed = Way.GetTranslation().Size2D() / Sequence->GetPlayLength();
		return Speed > 20 ? Speed : Otherwise;
	}
}

void UZwClips::Load(const FZwMoves& Moves)
{
	for (const auto& [Name, From] : Moves.Ways)
	{
		FZwGait& To = Ways.Add(Name);
		To.Idle = Clip(From.Idle);
		for (const FString& Path : From.Walk) To.Walk.Add(Clip(Path));
		for (const FString& Path : From.Jog) To.Jog.Add(Clip(Path));
		To.WalkSpeed = SpeedOf(To.Walk.Num() ? To.Walk[0] : nullptr, 160);
		To.JogSpeed = SpeedOf(To.Jog.Num() ? To.Jog[0] : nullptr, 420);
	}
	for (const auto& [Name, From] : Moves.Acts)
	{
		if (UAnimSequence* Sequence = Clip(From.Clip))
		{
			FZwClip& To = Acts.Add(Name);
			To.Sequence = Sequence;
			To.bLoop = From.Loop;
			To.bUpper = From.Upper;
		}
		else UE_LOG(LogTemp, Warning, TEXT("Zoawu: there is no clip %s for %s"), *From.Clip, *Name.ToString());
	}
}

float UZwAnim::Act(FName Name, float Rate)
{
	if (IsActing() && Acting() == Name && Playing.Last().Clip.bLoop) return Playing.Last().Clip.Sequence->GetPlayLength();
	for (FPlaying& Each : Playing) Each.Target = 0;
	const FZwClip* Found = Clips ? Clips->Acts.Find(Name) : nullptr;
	if (!Found) return 0;
	FPlaying& Next = Playing.AddDefaulted_GetRef();
	Next.Name = Name;
	Next.Clip = *Found;
	Next.Rate = Rate;
	// People who do the same thing do not do it in step.
	if (Found->bLoop) Next.Time = FMath::FRand() * Found->Sequence->GetPlayLength();
	return Found->Sequence->GetPlayLength() / FMath::Max(Rate, 0.01f);
}

void UZwAnim::Gait(const FZwGait& From, float Share, float DeltaSeconds)
{
	const float Speed = Going.Size();
	const float Moving = FMath::Clamp(Speed / 40, 0.f, 1.f);
	const bool bJogs = From.Jog.Num() > 0 && From.JogSpeed > From.WalkSpeed;
	const float Fast = bJogs ? FMath::Clamp((Speed - From.WalkSpeed) / (From.JogSpeed - From.WalkSpeed), 0.f, 1.f) : 0;
	if (From.Idle && Moving < 1)
	{
		Steps.Add({ From.Idle, FMath::Fmod(IdleTime, FMath::Max(From.Idle->GetPlayLength(), 0.01f)), Share * (1 - Moving), false });
	}
	const float Heading = FMath::Fmod(FMath::RadiansToDegrees(FMath::Atan2(Going.Y, Going.X)) + 360, 360.f) / 45;
	const auto Lay = [&](const TArray<TObjectPtr<UAnimSequence>>& Set, float Weight)
	{
		if (Weight <= 0.001f || !Set.Num()) return;
		const bool bAll = Set.Num() == 8;
		const int32 First = bAll ? FMath::FloorToInt(Heading) % 8 : 0;
		const float Next = bAll ? Heading - FMath::FloorToInt(Heading) : 0;
		const auto One = [&](int32 At, float W)
		{
			if (const UAnimSequence* Sequence = Set[At]; Sequence && W > 0.001f) Steps.Add({ Sequence, Phase * Sequence->GetPlayLength(), W, false });
		};
		One(First, Weight * (1 - Next));
		if (bAll) One((First + 1) % 8, Weight * Next);
	};
	Lay(From.Walk, Share * Moving * (1 - Fast));
	Lay(From.Jog, Share * Moving * Fast);
}

void UZwAnim::NativeUpdateAnimation(float DeltaSeconds)
{
	Super::NativeUpdateAnimation(DeltaSeconds);
	Steps.Reset();
	if (!Clips) return;
	if (const APawn* Pawn = Walker ? Walker.Get() : TryGetPawnOwner())
	{
		const FVector Local = Pawn->GetActorRotation().UnrotateVector(Pawn->GetVelocity());
		Going = FVector2f(FMath::Vector2DInterpTo(FVector2D(Going), FVector2D(Local.X, Local.Y), DeltaSeconds, 10));
	}
	if (Way != Now)
	{
		Before = Now;
		Now = Way;
		Change = Before.IsNone() ? 1 : 0;
	}
	Change = FMath::Min(1.f, Change + DeltaSeconds * 5);
	const FZwGait* To = Clips->Ways.Find(Now);
	const FZwGait* From = Clips->Ways.Find(Before);
	if (!To) To = Clips->Ways.Find(TEXT("unarmed"));
	if (!To) return;

	// One clock for all steps, so that feet meet the ground together while the clips are mixed.
	const float Speed = Going.Size();
	const UAnimSequence* Lead = To->Jog.Num() && Speed > (To->WalkSpeed + To->JogSpeed) / 2 ? To->Jog[0] : To->Walk.Num() ? To->Walk[0] : nullptr;
	if (Lead && Speed > 1)
	{
		const float Natural = To->Jog.Num() && Lead == To->Jog[0] ? To->JogSpeed : To->WalkSpeed;
		Phase = FMath::Frac(Phase + DeltaSeconds * FMath::Clamp(Speed / Natural, 0.4f, 1.8f) / Lead->GetPlayLength());
	}
	IdleTime += DeltaSeconds;
	Gait(*To, From ? Change : 1, DeltaSeconds);
	if (From && Change < 1) Gait(*From, 1 - Change, DeltaSeconds);

	for (int32 i = Playing.Num() - 1; i >= 0; --i)
	{
		FPlaying& Each = Playing[i];
		const float Length = Each.Clip.Sequence->GetPlayLength();
		Each.Time += DeltaSeconds * Each.Rate;
		if (Each.Clip.bLoop) Each.Time = FMath::Fmod(Each.Time, FMath::Max(Length, 0.01f));
		else if (Each.Time > Length - 0.2f) Each.Target = 0;
		Each.Weight = FMath::FInterpConstantTo(Each.Weight, Each.Target, DeltaSeconds, 5);
		if (Each.Weight <= 0 && Each.Target <= 0) Playing.RemoveAt(i);
	}
}

void FZwAnimProxy::PreUpdate(UAnimInstance* Instance, float DeltaSeconds)
{
	FAnimInstanceProxy::PreUpdate(Instance, DeltaSeconds);
	const UZwAnim* From = CastChecked<UZwAnim>(Instance);
	Steps = From->Steps;
	Pitch = From->Pitch;
	Over.Reset();
	for (const UZwAnim::FPlaying& Each : From->Playing)
	{
		Over.Add({ Each.Clip.Sequence, FMath::Min(Each.Time, Each.Clip.Sequence->GetPlayLength()), FMath::SmoothStep(0.f, 1.f, Each.Weight), Each.Clip.bUpper });
	}
}

namespace
{
	void Sample(const FZwLayer& Layer, FCompactPose& Pose, FBlendedCurve& Curve, UE::Anim::FStackAttributeContainer& Attributes)
	{
		FAnimationPoseData Data(Pose, Curve, Attributes);
		Layer.Sequence->GetAnimationPose(Data, FAnimExtractContext(static_cast<double>(Layer.Time), false));
		// The capsule carries the body. What the clip walked would be added to it.
		const FCompactPoseBoneIndex Root(0);
		Pose[Root] = Layer.Sequence->IsValidAdditive() ? FTransform(FQuat::Identity, FVector::ZeroVector, FVector::ZeroVector) : Pose.GetRefPose(Root);
	}
}

bool FZwAnimProxy::Evaluate(FPoseContext& Output)
{
	const FBoneContainer& Bones = Output.Pose.GetBoneContainer();
	Output.ResetToRefPose();

	float Total = 0;
	for (const FZwLayer& Layer : Steps)
	{
		if (!Layer.Sequence || Layer.Weight <= 0) continue;
		FPoseContext Next(this);
		Sample(Layer, Next.Pose, Next.Curve, Next.CustomAttributes);
		Total += Layer.Weight;
		const float Share = Layer.Weight / Total;
		for (const FCompactPoseBoneIndex Bone : Output.Pose.ForEachBoneIndex()) Output.Pose[Bone].BlendWith(Next.Pose[Bone], Share);
	}

	const int32 Spine = Bones.GetPoseBoneIndexForBoneName(TEXT("spine_01"));
	const FCompactPoseBoneIndex From = Spine == INDEX_NONE ? FCompactPoseBoneIndex(INDEX_NONE) : Bones.MakeCompactPoseIndex(FMeshPoseBoneIndex(Spine));
	const auto Above = [&](FCompactPoseBoneIndex Bone) { return From != INDEX_NONE && (Bone == From || Bones.BoneIsChildOf(Bone, From)); };
	for (const FZwLayer& Layer : Over)
	{
		if (!Layer.Sequence || Layer.Weight <= 0) continue;
		FPoseContext Next(this);
		const bool bAdds = Layer.Sequence->IsValidAdditive();
		if (bAdds) Next.ResetToAdditiveIdentity();
		Sample(Layer, Next.Pose, Next.Curve, Next.CustomAttributes);
		float Share = Layer.Weight;
		if (bAdds)
		{
			// A flinch or a recoil is written as a change to a pose, and is no pose of its own.
			FPoseContext Sum(this);
			Sum = Output;
			FAnimationPoseData To(Sum), Change(Next);
			FAnimationRuntime::AccumulateAdditivePose(To, Change, Layer.Weight, Layer.Sequence->GetAdditiveAnimType());
			Next = Sum;
			Share = 1;
		}
		for (const FCompactPoseBoneIndex Bone : Output.Pose.ForEachBoneIndex())
		{
			if (!Layer.bUpper || Above(Bone)) Output.Pose[Bone].BlendWith(Next.Pose[Bone], Share);
		}
	}

	if (FMath::Abs(Pitch) > 0.5f)
	{
		// The chest carries the aim, a third in each bone, around the axis from shoulder to shoulder.
		for (const TCHAR* Name : { TEXT("spine_02"), TEXT("spine_03"), TEXT("spine_04") })
		{
			const int32 Index = Bones.GetPoseBoneIndexForBoneName(Name);
			if (Index == INDEX_NONE) continue;
			const FCompactPoseBoneIndex Bone = Bones.MakeCompactPoseIndex(FMeshPoseBoneIndex(Index));
			if (Bone == INDEX_NONE) continue;
			FQuat Parent = FQuat::Identity;
			for (FCompactPoseBoneIndex At = Bones.GetParentBoneIndex(Bone); At != INDEX_NONE; At = Bones.GetParentBoneIndex(At)) Parent = Output.Pose[At].GetRotation() * Parent;
			const FQuat Lean(FVector::XAxisVector, FMath::DegreesToRadians(-Pitch / 3));  // the mesh looks along Y
			Output.Pose[Bone].SetRotation((Parent.Inverse() * Lean * Parent * Output.Pose[Bone].GetRotation()).GetNormalized());
		}
	}
	Output.Pose.NormalizeRotations();
	return true;
}
