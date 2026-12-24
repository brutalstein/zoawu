#include "ZwBody.h"
#include "Animation/AnimSequence.h"
#include "Animation/Skeleton.h"
#include "BonePose.h"

namespace
{
	const TCHAR* Names[] = {
		TEXT("pelvis"), TEXT("spine_01"), TEXT("spine_02"), TEXT("spine_03"), TEXT("spine_04"), TEXT("spine_05"), TEXT("neck_01"), TEXT("neck_02"), TEXT("head"),
		TEXT("thigh_l"), TEXT("calf_l"), TEXT("foot_l"), TEXT("ball_l"), TEXT("thigh_r"), TEXT("calf_r"), TEXT("foot_r"), TEXT("ball_r"),
		TEXT("upperarm_l"), TEXT("lowerarm_l"), TEXT("hand_l"), TEXT("upperarm_r"), TEXT("lowerarm_r"), TEXT("hand_r"),
	};
	static_assert(UE_ARRAY_COUNT(Names) == static_cast<int32>(EZwBone::Num));

	// The mesh looks along Y: its right is -X.
	const FVector Up = FVector::ZAxisVector, Across = FVector::XAxisVector, Ahead3 = FVector::YAxisVector;

	FQuat About(const FVector& Axis, float Degrees) { return FQuat(Axis, FMath::DegreesToRadians(Degrees)); }

	/** Turns and moves bones beside the body, while the pose keeps them beside their parents. */
	struct FRig
	{
		FCompactPose& Pose;
		const FBoneContainer& Bones;
		const TArray<FCompactPoseBoneIndex, TInlineAllocator<static_cast<int32>(EZwBone::Num)>>& Index;

		FCompactPoseBoneIndex Of(EZwBone Bone) const { return Index[static_cast<int32>(Bone)]; }
		FTransform Whole(FCompactPoseBoneIndex Bone) const
		{
			if (Bone == INDEX_NONE) return FTransform::Identity;
			FTransform Sum = Pose[Bone];
			for (FCompactPoseBoneIndex At = Bones.GetParentBoneIndex(Bone); At != INDEX_NONE; At = Bones.GetParentBoneIndex(At)) Sum *= Pose[At];
			return Sum;
		}
		FTransform At(EZwBone Bone) const { return Whole(Of(Bone)); }
		FVector Place(EZwBone Bone) const { return At(Bone).GetLocation(); }
		void SetTurn(EZwBone Bone, const FQuat& To)
		{
			const FQuat Parent = Whole(Bones.GetParentBoneIndex(Of(Bone))).GetRotation();
			Pose[Of(Bone)].SetRotation((Parent.Inverse() * To).GetNormalized());
		}
		void Turn(EZwBone Bone, const FQuat& By) { SetTurn(Bone, By * At(Bone).GetRotation()); }
		void Shift(EZwBone Bone, const FVector& By)
		{
			Pose[Of(Bone)].AddToTranslation(Whole(Bones.GetParentBoneIndex(Of(Bone))).InverseTransformVector(By));
		}
		void Limb(EZwBone Upper, EZwBone Lower, EZwBone End, const FVector& To, const FQuat& Turned)
		{
			Bend(Upper, Lower, End, To);
			SetTurn(End, Turned);
		}
		/** Bends a limb so that its end comes to a place. It keeps the way it was bent. */
		void Bend(EZwBone Upper, EZwBone Lower, EZwBone End, const FVector& To)
		{
			const FVector A = Place(Upper), B = Place(Lower), C = Place(End);
			const double Long = FVector::Dist(A, B), Short = FVector::Dist(B, C);
			if (Long < 1e-3 || Short < 1e-3) return;
			const double Far = FMath::Clamp(FVector::Dist(A, To), FMath::Abs(Long - Short) + 1, (Long + Short) * 0.998);
			const auto Open = [&](double Reach) { return FMath::Acos(FMath::Clamp((Long * Long + Short * Short - Reach * Reach) / (2 * Long * Short), -1.0, 1.0)); };
			FVector Hinge = FVector::CrossProduct(C - B, A - B);
			if (!Hinge.Normalize(1e-3)) Hinge = At(Lower).GetRotation().RotateVector(Up);
			Turn(Lower, FQuat(Hinge, Open(FVector::Dist(A, C)) - Open(Far)));
			const FVector Reach = Place(End) - A, Goal = To - A;
			if (!Reach.IsNearlyZero() && !Goal.IsNearlyZero()) Turn(Upper, FQuat::FindBetweenVectors(Reach, Goal));
		}
	};

	float Fade(float Rate, float DeltaSeconds) { return FMath::Exp(-Rate * DeltaSeconds); }
}

void FZwGauge::Add(const FZwGauge& Other)
{
	Slid += Other.Slid;
	Carried += Other.Carried;
	Gap += Other.Gap;
	Gripped += Other.Gripped;
	Astray += Other.Astray;
	Aimed += Other.Aimed;
	Off += Other.Off;
	Stood += Other.Stood;
	Jerks += Other.Jerks;
	Frames += Other.Frames;
}

FZwGauge FZwGauge::Since(const FZwGauge& Before) const
{
	FZwGauge Less = *this;
	Less.Slid -= Before.Slid;
	Less.Carried -= Before.Carried;
	Less.Gap -= Before.Gap;
	Less.Gripped -= Before.Gripped;
	Less.Astray -= Before.Astray;
	Less.Aimed -= Before.Aimed;
	Less.Off -= Before.Off;
	Less.Stood -= Before.Stood;
	Less.Jerks -= Before.Jerks;
	Less.Frames -= Before.Frames;
	return Less;
}

FString FZwGauge::Say() const
{
	return FString::Printf(TEXT("slide=%.2f ground=%.2f grip=%.2f aim=%.2f jerks=%.2f frames=%d"),
		Slid / FMath::Max(Carried, 0.01), Off / FMath::Max(Stood, 1), Gap / FMath::Max(Gripped, 1), Astray / FMath::Max(Aimed, 1), 1000.0 * Jerks / FMath::Max(Frames, 1), Frames);
}

void FZwBody::Reset()
{
	for (FFoot& Each : Foot) Each = FFoot();
	Speed = Push = FVector::ZeroVector;
	Down = Smooth = Still = 0;
	bKnown = false;
}

void FZwBody::Place(int32 Side, const FVector& Ball, const FZwSense& Sense)
{
	FFoot& Now = Foot[Side];
	const FFoot& Other = Foot[1 - Side];
	const float Seconds = FMath::Max(Sense.DeltaSeconds, 1e-3f), Go = Sense.Velocity.Size2D();
	const FVector Want = Sense.Root.TransformPosition(Ball);
	// How fast the clip carries the foot over the ground. A foot that stands does not go at all, when clip and way agree.
	const float Pace = Now.bKnown ? (Sense.Root.TransformVector(Ball - Now.Was) / Seconds + Sense.Velocity).Size2D() : 0;
	// A foot that carries goes back under the body.
	Now.bCarries = Go < 15 || (Now.bKnown && FVector::DotProduct(Sense.Root.TransformVector(Ball - Now.Was) / Seconds, Sense.Velocity.GetSafeNormal2D()) < -0.3f * Go);
	Now.Was = Ball;
	Now.bKnown = true;
	// Whoever stands does not push the feet over the ground into another stance, but lifts them.
	const bool bOn = Sense.bStands && Ball.Z < 7 && Pace < (Go < 15 ? 600 : 0) +  (Now.bStands ? Go * 0.8f + 45 : Go * (Now.bCarries ? 0.7f : 0.45f) + 25);

	if (Now.Step >= 0)
	{
		Now.Step += Seconds;
		const float Part = FMath::Min(1.f, Now.Step / (Go > 20 ? 0.2f : 0.34f)), Left = 1 - FMath::SmoothStep(0.f, 1.f, Part);
		Now.Off = Now.StepOff * Left;
		Now.OffYaw = Now.StepYaw * Left;
		Now.Rise = FMath::Sin(PI * Part) * FMath::Clamp(Now.StepOff.Size() * 0.3f + FMath::Abs(Now.StepYaw) * 0.08f, 3.f, 8.f);
		if (Part < 1) return;
		Now.Step = -1;
		Now.Rise = 0;
	}
	// Coming to rest, a clip draws a low foot over the ground. It is lifted there instead, and stays while the other one is in the air.
	const bool bDrawn = !bOn && Now.bStands && Sense.bStands && Ball.Z < 7 && Go < 160;
	if (!bOn && !(bDrawn && Other.Step >= 0))
	{
		if (bDrawn)
		{
			Now.bStands = false;
			Now.Step = 0;
			Now.StepOff = Now.Off.GetClampedToMaxSize(60);
			Now.StepYaw = Now.OffYaw;
			return;
		}
		Now.bStands = false;
		Now.Off *= Fade(9, Seconds);
		Now.OffYaw *= Fade(9, Seconds);
		return;
	}
	if (!Now.bStands)
	{
		Now.bStands = true;
		Now.Stand = Want + Now.Off;
		Now.Yaw = Heading + Now.OffYaw;
	}
	Now.Off = (Now.Stand - Want) * FVector(1, 1, 0);
	Now.OffYaw = FRotator::NormalizeAxis(Now.Yaw - Heading);
	// Too far from where it belongs: it is lifted and set down there, one foot after the other. Whoever came to rest sets the feet right.
	const bool bRests = Go < 15;
	const float Far = !bRests ? 24 : Still > 0.5f ? 6 : 13, Turned = !bRests ? 45 : Still > 0.5f ? 14 : 34;
	const float Over = FMath::Max(Now.Off.Size() / Far, FMath::Abs(Now.OffYaw) / Turned);
	if (Over < 1 || (Other.Step >= 0 && Over < 2)) return;
	Now.bStands = false;
	Now.Step = 0;
	Now.StepOff = Now.Off.GetClampedToMaxSize(60);
	Now.StepYaw = Now.OffYaw;
}

void FZwBody::Solve(FCompactPose& Pose, const FBoneContainer& Bones, const FZwSense& Sense)
{
	if (!Index.Num() || Serial != Bones.GetSerialNumber())
	{
		Serial = Bones.GetSerialNumber();
		Index.Reset();
		for (const TCHAR* Name : Names)
		{
			const int32 At = Bones.GetPoseBoneIndexForBoneName(Name);
			Index.Add(At == INDEX_NONE ? FCompactPoseBoneIndex(INDEX_NONE) : Bones.MakeCompactPoseIndex(FMeshPoseBoneIndex(At)));
		}
	}
	if (Index.Contains(FCompactPoseBoneIndex(INDEX_NONE))) return;
	FRig Rig{ Pose, Bones, Index };
	const float Seconds = FMath::Max(Sense.DeltaSeconds, 1e-3f);
	const FVector Now = Sense.Root.GetLocation();
	if (bKnown && (Sense.DeltaSeconds > 0.3f || FVector::Dist(Now, Here) > 120 + 2 * Sense.Velocity.Size() * Seconds)) Reset();
	const bool bWasKnown = bKnown;
	const float WasHeading = Heading;
	Heading = Sense.Root.Rotator().Yaw;
	Clock += Seconds * (0.9f + 0.2f * Sense.Nature);
	const float Go = Sense.Velocity.Size2D(), Turning = bKnown ? FMath::Abs(FRotator::NormalizeAxis(Heading - WasHeading)) / Seconds : 0;
	Still = Go < 15 && Turning < 20 ? Still + Seconds : 0;

	// A kerb or a stair lifts the capsule at once. The body follows.
	const double Rise = Now.Z - Here.Z;
	if (bKnown && Sense.bStands && FMath::Abs(Rise) > 3.f * (Seconds * 60.f)) Smooth = FMath::Clamp(Smooth - Rise, -45.f, 45.f);
	Smooth *= Fade(9, Seconds);
	Here = Now;

	static constexpr EZwBone Thigh[] = { EZwBone::ThighL, EZwBone::ThighR }, Calf[] = { EZwBone::CalfL, EZwBone::CalfR }, Ankle[] = { EZwBone::FootL, EZwBone::FootR }, Toes[] = { EZwBone::BallL, EZwBone::BallR };
	static constexpr EZwBone Arm[] = { EZwBone::ArmL, EZwBone::ArmR }, Forearm[] = { EZwBone::ForearmL, EZwBone::ForearmR }, Hand[] = { EZwBone::HandL, EZwBone::HandR };
	const FQuat Back = Sense.Root.GetRotation().Inverse();
	FTransform Stands[2];
	FVector Ball[2];
	for (int32 i = 0; i < 2; ++i)
	{
		Stands[i] = Rig.At(Ankle[i]);
		Ball[i] = Rig.Place(Toes[i]);
		Place(i, Ball[i], Sense);
		const float Floor = Sense.bStands ? FMath::Clamp(Sense.Floor[i] - Now.Z, -45.f, 45.f) : 0;
		Foot[i].Floor = bKnown ? FMath::Lerp(Floor, Foot[i].Floor, Fade(14, Seconds)) : Floor;
		Foot[i].Slope = FMath::Lerp(Sense.bStands ? Back.RotateVector(Sense.Slope[i]) : Up, Foot[i].Slope, bKnown ? Fade(12, Seconds) : 0).GetSafeNormal();
	}
	Down = FMath::Lerp(FMath::Min(Foot[0].Floor, Foot[1].Floor), Down, bKnown ? Fade(9, Seconds) : 0);

	// ---- the trunk
	const FVector Pull = bKnown ? ((Sense.Velocity - Speed) / Seconds).GetClampedToMaxSize(1000) : FVector::ZeroVector;
	Speed = Sense.Velocity;
	Push = FMath::Lerp(Pull * FVector(1, 1, 0), Push, Fade(5, Seconds));
	bKnown = true;
	const FVector Leans = Sense.bStands ? Back.RotateVector(Push) * FMath::Clamp(Go / 250, 0.f, 1.f) : FVector::ZeroVector;
	const float Forward = FMath::Clamp(Leans.Y * 0.009f, -5.0, 6.0), Aside = FMath::Clamp(-Leans.X * 0.011f, -8.0, 8.0);
	const FQuat Lean = About(Across, -Forward) * About(Ahead3, -Aside);

	float Bow = 0, Sink = 0;
	FVector Way = Ahead3;
	for (int32 i = 0; i < 2; ++i)
	{
		if (Sense.Reaches[i] <= 0) continue;
		const FVector To = Sense.Root.InverseTransformPosition(Sense.Reach[i]), From = Rig.Place(Arm[i]);
		const double Length = FVector::Dist(From, Rig.Place(Forearm[i])) + FVector::Dist(Rig.Place(Forearm[i]), Rig.Place(Hand[i]));
		const float Over = FMath::Max(0.0, FVector::Dist(From, To) - 0.9 * Length), Low = FMath::Clamp((From.Z - To.Z - 40) / 60, 0.0, 1.0);
		if (Over * Sense.Reaches[i] <= Bow) continue;
		Bow = Over * Sense.Reaches[i];
		Sink = FMath::Min(Over * 0.55f, 44.f) * Low * Sense.Reaches[i];
		Way = (To * FVector(1, 1, 0)).GetSafeNormal(1e-3, Ahead3);
	}
	Bow = FMath::Min(Bow * 1.1f, 52.f);

	Sits = FMath::Lerp(Sense.Seat > 0 ? 1.f : 0.f, Sits, Fade(5, Seconds));
	const float High = Rig.Place(EZwBone::Pelvis).Z, ToSeat = Sense.Seat > 0 ? FMath::Clamp(Sense.Seat + 10 - High, -25.f, 25.f) * Sits : 0;
	const float Sway = Go < 15 && Sense.bStands ? FMath::Sin(Clock * 0.41f + Sense.Nature * 6) * 1.1f : 0;
	Rig.Shift(EZwBone::Pelvis, FVector(Sway + FMath::Tan(FMath::DegreesToRadians(-Aside)) * 30, FMath::Tan(FMath::DegreesToRadians(Forward)) * 25, Down + Smooth + ToSeat - Sink));
	Rig.Turn(EZwBone::Pelvis, Lean);
	if (Bow > 0.1f) for (const EZwBone Bone : { EZwBone::Pelvis, EZwBone::Spine1, EZwBone::Spine2, EZwBone::Spine3 }) Rig.Turn(Bone, About(FVector::CrossProduct(Up, Way), Bow / 4));
	Rig.Turn(EZwBone::Spine3, About(Across, FMath::Sin(Clock * 1.5f) * 0.5f));
	// The chest carries the aim, a third in each bone, around the axis from shoulder to shoulder.
	if (FMath::Abs(Sense.Pitch) > 0.5f) for (const EZwBone Bone : { EZwBone::Spine2, EZwBone::Spine3, EZwBone::Spine4 }) Rig.Turn(Bone, About(Across, Sense.Pitch / 3));
	// Whoever leans keeps the eyes level.
	Rig.Turn(EZwBone::Neck2, About(Ahead3, Aside * 0.6f) * About(FVector::CrossProduct(Up, Way), -Bow * 0.4f));

	// ---- the head
	FVector2f Want = FVector2f::ZeroVector;
	float Looking = Sense.Look;
	if (Looking > 0)
	{
		const FVector To = Sense.Root.InverseTransformPosition(Sense.LookAt) - Rig.Place(EZwBone::Head);
		const float Yaw = FRotator::NormalizeAxis(FMath::RadiansToDegrees(FMath::Atan2(To.Y, To.X)) - 90), Pitch = FMath::RadiansToDegrees(FMath::Atan2(To.Z, To.Size2D()));
		if (FMath::Abs(Yaw) > 115) Looking = 0;
		else Want = { FMath::Clamp(Yaw, -72.f, 72.f), FMath::Clamp(Pitch - Sense.Pitch, -38.f, 30.f) };
	}
	Looks = FMath::Lerp(Looking, Looks, Fade(3, Seconds));
	const float Takes = 0.16f + 0.08f * Sense.Nature;
	FMath::CriticallyDampedSmoothing(Gaze.X, GazeSpeed.X, Want.X, 0.f, FMath::Min(Seconds, 0.1f), Takes);
	FMath::CriticallyDampedSmoothing(Gaze.Y, GazeSpeed.Y, Want.Y, 0.f, FMath::Min(Seconds, 0.1f), Takes);
	Ahead = (Want - Gaze) * Looks;
	if (Looks > 0.01f)
	{
		static constexpr TPair<EZwBone, float> Shares[] = { { EZwBone::Spine4, 0.1f }, { EZwBone::Spine5, 0.12f }, { EZwBone::Neck1, 0.23f }, { EZwBone::Neck2, 0.2f }, { EZwBone::Head, 0.35f } };
		float Round = 0;
		for (const auto& [Bone, Share] : Shares)
		{
			Round += Gaze.X * Looks * Share;
			Rig.Turn(Bone, About(About(Up, Round).RotateVector(Across), Gaze.Y * Looks * Share) * About(Up, Gaze.X * Looks * Share));
		}
	}

	// ---- the hands
	const FVector Aim(0, FMath::Cos(FMath::DegreesToRadians(Sense.Pitch)), FMath::Sin(FMath::DegreesToRadians(Sense.Pitch)));
	const auto Points = [&] { return Rig.At(EZwBone::HandR).GetRotation().RotateVector(Sense.Barrel).GetSafeNormal(); };
	// Bodies differ from the one that was recorded. The arm brings the weapon into the line, the other hand comes along.
	if (Sense.Aims > 0 && !Sense.Barrel.IsNearlyZero()) Rig.Turn(EZwBone::ArmR, FQuat::Slerp(FQuat::Identity, FQuat::FindBetweenNormals(Points(), Aim), Sense.Aims * Sense.Grips));
	// A weapon that is not needed points to the ground.
	if (Sense.Lowered > 0) Rig.Turn(EZwBone::HandR, About(Across, -32 * Sense.Lowered));
	for (int32 i = 0; i < 2; ++i)
	{
		if (Sense.Reaches[i] <= 0) continue;
		// The palm is a little further than the wrist.
		const FVector At = Rig.Place(Hand[i]), Goal = Sense.Root.InverseTransformPosition(Sense.Reach[i]);
		Rig.Bend(Arm[i], Forearm[i], Hand[i], FMath::Lerp(At, Goal - (Goal - Rig.Place(Arm[i])).GetSafeNormal() * 9, Sense.Reaches[i]));
	}
	if (Sense.Grips > 0)
	{
		const FTransform To = Sense.Grip * Rig.At(EZwBone::HandR), At = Rig.At(EZwBone::HandL);
		Rig.Limb(EZwBone::ArmL, EZwBone::ForearmL, EZwBone::HandL, FMath::Lerp(At.GetLocation(), To.GetLocation(), Sense.Grips), FQuat::Slerp(At.GetRotation(), To.GetRotation(), Sense.Grips));
#if !UE_BUILD_SHIPPING
		if (Sense.Grips >= 1) { Gauge.Gap += FVector::Dist(Rig.Place(EZwBone::HandL), To.GetLocation()); ++Gauge.Gripped; }
		// Both hands stay on it while it goes up or down: that is not aimed badly.
		if (Sense.Grips >= 1 && Sense.Aims >= 1) { ++Gauge.Aimed; Gauge.Astray += FMath::RadiansToDegrees(FMath::Acos(FMath::Clamp(FVector::DotProduct(Points(), Aim), -1.0, 1.0))); }
#endif
	}

	// ---- the feet
	FTransform Goes[2];
	float Lacks = 0;
	for (int32 i = 0; i < 2; ++i)
	{
		const FFoot& It = Foot[i];
		const float Flat = FMath::Clamp(1 - (Ball[i].Z - 4) / 8, 0.0, 1.0) * (It.Step >= 0 ? 0.5f : 1.f);
		const FQuat Turn = FQuat::Slerp(FQuat::Identity, FQuat::FindBetweenNormals(Up, It.Slope), Flat) * About(Up, It.OffYaw);
		const FVector To = Ball[i] + Back.RotateVector(It.Off) + Up * (It.Floor + It.Rise);
		Goes[i] = FTransform(Turn * Stands[i].GetRotation(), To + Turn.RotateVector(Stands[i].GetLocation() - Ball[i]));
		Feet[i] = Sense.Root.TransformPosition(To);
		const FVector Hip = Rig.Place(Thigh[i]);
		const double Length = FVector::Dist(Hip, Rig.Place(Calf[i])) + FVector::Dist(Rig.Place(Calf[i]), Rig.Place(Ankle[i]));
		Lacks = FMath::Max<float>(Lacks, FVector::Dist(Hip, Goes[i].GetLocation()) - 0.995 * Length);
	}
	if (Lacks > 0) Rig.Shift(EZwBone::Pelvis, -Up * FMath::Min(Lacks * 1.05f, 14.f));
	for (int32 i = 0; i < 2; ++i) Rig.Limb(Thigh[i], Calf[i], Ankle[i], Goes[i].GetLocation(), Goes[i].GetRotation());

	Hips = Sense.Root.TransformPosition(Rig.Place(EZwBone::Pelvis));

#if !UE_BUILD_SHIPPING
	// ---- how well it went. Frames too far apart tell nothing.
	const bool bCounts = Sense.DeltaSeconds > 0 && Sense.DeltaSeconds < 0.1f;
	const EZwBone Hinges[] = { EZwBone::CalfL, EZwBone::CalfR, EZwBone::ForearmL, EZwBone::ForearmR };
	bool bJerks = false;
	for (int32 i = 0; i < 4; ++i)
	{
		const FQuat Bent = Pose[Rig.Of(Hinges[i])].GetRotation();
		bJerks |= bWasKnown && FMath::RadiansToDegrees(Bent.AngularDistance(Joints[i])) > FMath::Max(25.f, 1300 * Seconds);
		Joints[i] = Bent;
	}
	if (bCounts) { ++Gauge.Frames; Gauge.Jerks += bJerks; }
	for (int32 i = 0; i < 2; ++i)
	{
		FFoot& It = Foot[i];
		const FVector Shows = Sense.Root.TransformPosition(Rig.Place(Toes[i]));
		// What counts is what the clip does with the foot, not what this code made of it.
		const bool bLies = Sense.bStands && It.bCarries && Ball[i].Z < 7 && Ball[i].Z <= Ball[1 - i].Z && It.Step < 0;
		// The frame in which it comes down is still its way through the air.
		if (bCounts && It.bLay && bLies)
		{
			Gauge.Slid += FVector::Dist2D(Shows, It.Shown);
			Gauge.Carried += Seconds;
		}
		if (bCounts && It.bStands)
		{
			Gauge.Off += FMath::Abs(Shows.Z - Sense.Floor[i] - Ball[i].Z);
			++Gauge.Stood;
		}
		It.Shown = Shows;
		It.bLay = bLies;
	}
#endif
}

FTransform ZwBeside(const UAnimSequence* Sequence, float Time, FName Bone, FName Of)
{
	const USkeleton* Skeleton = Sequence ? Sequence->GetSkeleton() : nullptr;
	if (!Skeleton) return FTransform::Identity;
	const FReferenceSkeleton& All = Skeleton->GetReferenceSkeleton();
	const auto Whole = [&](FName Name)
	{
		FTransform Sum = FTransform::Identity;
		for (int32 At = All.FindBoneIndex(Name); At != INDEX_NONE; At = All.GetParentIndex(At))
		{
			FTransform Local = All.GetRefBonePose()[At];
			Sequence->GetBoneTransform(Local, FSkeletonPoseBoneIndex(At), FAnimExtractContext(static_cast<double>(Time)), false);
			Sum *= Local;
		}
		return Sum;
	};
	return Whole(Bone).GetRelativeTransform(Whole(Of));
}
