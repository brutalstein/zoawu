#pragma once
#include "CoreMinimal.h"
#include "BoneContainer.h"

struct FCompactPose;

/** The bones that body mechanics work with. The bodies of every game have them under these names. */
enum class EZwBone : uint8
{
	Pelvis, Spine1, Spine2, Spine3, Spine4, Spine5, Neck1, Neck2, Head,
	ThighL, CalfL, FootL, BallL, ThighR, CalfR, FootR, BallR,
	ArmL, ForearmL, HandL, ArmR, ForearmR, HandR,
	Num,
};

/** What the world and the mind ask of a body in this frame. Read on the game thread, answered together with the pose. */
struct FZwSense
{
	FTransform Root;
	FVector Velocity = FVector::ZeroVector;
	float DeltaSeconds = 0;
	/** Somebody is on their own two feet: these are held where they stand. */
	bool bStands = false;
	/** Height of the ground under each foot, and how it lies. */
	float Floor[2] = { 0, 0 };
	FVector Slope[2] = { FVector::UpVector, FVector::UpVector };

	/** Degrees that the chest looks up. */
	float Pitch = 0;
	FVector LookAt = FVector::ZeroVector;
	float Look = 0;

	/** Where a hand goes, the left one first, and how much of the way it is there. */
	FVector Reach[2] = { FVector::ZeroVector, FVector::ZeroVector };
	float Reaches[2] = { 0, 0 };

	/** The left hand on what the right one holds, as the two were recorded. */
	FTransform Grip;
	float Grips = 0;
	/** Which way the weapon points, beside the right hand, and how much it has to point where the body aims. */
	FVector Barrel = FVector::ZeroVector;
	float Aims = 0;
	/** A weapon in a hand that hangs down. */
	float Lowered = 0;
	/** Height of what somebody sits on, over the ground. Zero when they do not sit. */
	float Seat = 0;
	/** How this one differs from the next: 0 to 1. */
	float Nature = 0;
};

/** How well a body moved, over all frames since the start. */
struct FZwGauge
{
	/** cm that feet slid while they carried weight, and the seconds that they did. */
	double Slid = 0, Carried = 0;
	/** cm between the left hand and its place on a weapon, summed over frames. */
	double Gap = 0;
	int32 Gripped = 0, Aimed = 0;
	/** Degrees between where a weapon points and where it should. */
	double Astray = 0;
	/** cm of feet over or under the ground, summed over standing feet. */
	double Off = 0;
	int32 Stood = 0;
	/** Frames in which a knee or an elbow jumped, of all. */
	int32 Jerks = 0, Frames = 0;

	void Add(const FZwGauge& Other);
	FZwGauge Since(const FZwGauge& Before) const;
	FString Say() const;
};

/**
 * The mechanics of a body, on top of any clip and for any skeleton with these bones: feet stay where they stand and
 * meet the ground, a turn on the spot is made with steps, both hands hold a weapon, a hand goes to what it takes,
 * the head turns before the body, and a runner leans into the bend.
 */
struct FZwBody
{
	void Solve(FCompactPose& Pose, const FBoneContainer& Bones, const FZwSense& Sense);
	/** Forgets where the feet stood: after a jump to another place, or when nobody looked for a while. */
	void Reset();

	/** World places of the feet of the last frame, to look for the ground under. */
	FVector Feet[2] = { FVector::ZeroVector, FVector::ZeroVector };
	FVector Hips = FVector::ZeroVector;
	/** Degrees that the head has still to go to what it looks at: the eyes go there first. */
	FVector2f Ahead = FVector2f::ZeroVector;
	FZwGauge Gauge;

private:
	struct FFoot
	{
		/** The ball of the foot in the world while it stands, and which way the foot points. */
		FVector Stand = FVector::ZeroVector, Shown = FVector::ZeroVector;
		/** Where the clip had the ball in the last frame, beside the body. */
		FVector Was = FVector::ZeroVector;
		float Yaw = 0;
		/** From the clip to where the foot is. */
		FVector Off = FVector::ZeroVector;
		float OffYaw = 0;
		/** Seconds into a step of its own, or less than zero. */
		float Step = -1;
		FVector StepOff = FVector::ZeroVector;
		float StepYaw = 0;
		float Rise = 0, Floor = 0;
		FVector Slope = FVector::UpVector;
		bool bStands = false, bKnown = false, bShown = false, bCarries = false;
	};
	/** Decides whether a foot stands, steps or swings. `Ball` is beside the body, as the clip has it. */
	void Place(int32 Side, const FVector& Ball, const FZwSense& Sense);

	FFoot Foot[2];
	FVector Speed = FVector::ZeroVector, Push = FVector::ZeroVector;
	FVector2f Gaze = FVector2f::ZeroVector, GazeSpeed = FVector2f::ZeroVector;
	FVector Here = FVector::ZeroVector;
	float Down = 0, Smooth = 0, Heading = 0, Still = 0, Clock = 0, Looks = 0, Sits = 0;
	FQuat Joints[4] = { FQuat::Identity, FQuat::Identity, FQuat::Identity, FQuat::Identity };
	bool bKnown = false;
	TArray<FCompactPoseBoneIndex, TInlineAllocator<static_cast<int32>(EZwBone::Num)>> Index;
	uint16 Serial = 0;
};

/** Where one bone of a clip is beside another, as it was recorded: on the skeleton of the clip, not on the body that plays it. */
FTransform ZwBeside(const class UAnimSequence* Sequence, float Time, FName Bone, FName Of);
