#include "ZwFace.h"
#include "Components/SkeletalMeshComponent.h"
#include "Engine/World.h"
#include "ZwAnim.h"
#include "ZwPerson.h"

void FZwMouth::Read(const int16* Samples, int32 Count, int32 Channels, int32 Rate)
{
	Steps.Reset();
	if (!Samples || Count <= 0 || Rate <= 0) return;
	const int32 Size = FMath::Max(1, FMath::RoundToInt32(Rate * Every)), Frames = Count / FMath::Max(1, Channels);
	float Loudest = 0;
	for (int32 From = 0; From + Size <= Frames; From += Size)
	{
		double Sum = 0;
		int32 Turns = 0;
		for (int32 i = 0; i < Size; ++i)
		{
			const int32 Now = Samples[(From + i) * Channels];
			Sum += static_cast<double>(Now) * Now;
			if (i && (Now < 0) != (Samples[(From + i - 1) * Channels] < 0)) ++Turns;
		}
		const float Loud = static_cast<float>(FMath::Sqrt(Sum / Size)) / 32768.f;
		Loudest = FMath::Max(Loudest, Loud);
		Steps.Add({ Loud, Turns / Every });
	}
	for (FVector2f& Step : Steps)
	{
		const float Loud = Loudest > 0 ? Step.X / Loudest : 0, Turns = Step.Y;
		// Hissing sounds are made with the teeth close together, whatever their loudness.
		const float Hiss = FMath::Clamp((Turns - 5000) / 4000, 0.f, 1.f);
		Step.X = Loud < 0.04f ? 0 : FMath::Pow(Loud, 0.6f) * (1 - 0.75f * Hiss);
		Step.Y = Loud < 0.04f ? 0 : FMath::Clamp((Turns - 1500) / 1500, -1.f, 1.f);
	}
}

FVector2f FZwMouth::At(double Now) const
{
	const int32 Step = FMath::FloorToInt32((Now - Since) / Every);
	return Steps.IsValidIndex(Step) ? Steps[Step] : FVector2f::ZeroVector;
}

FZwFaceProxy::FZwFaceProxy(UAnimInstance* Instance) : FAnimInstanceProxy(Instance)
{
	Follow.bUseAttachedParent = true;
	Follow.bCopyCurves = false;
}

void UZwFace::NativeUpdateAnimation(float DeltaSeconds)
{
	if (!IsValid(Of) || Of->IsActorBeingDestroyed() || !GetWorld()) { bShown = false; return; }
	const UZwAnim* Moves = Of->Anim();
	const USkeletalMeshComponent* Mesh = GetSkelMeshComponent();
	// Nobody sees lips, blinks or eye darts from far away or off-screen.
	bShown = Moves && Moves->bClose && Mesh && Mesh->WasRecentlyRendered(0.3f);
	if (!bShown) return;
	const bool bAwake = Of->IsUp();
	// A voice plays in real seconds, also when the game runs faster.
	const FVector2f Want = bAwake ? Of->Mouth.At(GetWorld()->GetRealTimeSeconds()) : FVector2f(Of->bDead ? 0.25f : 0.12f, 0);
	Open = FMath::FInterpTo(Open, Want.X, DeltaSeconds, Want.X > Open ? 28.f : 16.f);
	Shape = FMath::FInterpTo(Shape, Want.Y, DeltaSeconds, 12.f);

	if (!bAwake)
	{
		Lids = FMath::FInterpTo(Lids, Of->bDead ? 0.7f : 1.f, DeltaSeconds, 5.f);
		return;
	}
	if ((BlinkIn -= DeltaSeconds) < -0.16f) BlinkIn = FMath::FRandRange(1.8f, 6.f);
	Lids = BlinkIn < 0 ? FMath::Sin(PI * FMath::Clamp(-BlinkIn / 0.16f, 0.f, 1.f)) : 0;
	if ((LookIn -= DeltaSeconds) < 0)
	{
		LookIn = FMath::FRandRange(0.5f, 2.6f);
		LookTo = { FMath::FRandRange(-0.16f, 0.16f), FMath::FRandRange(-0.08f, 0.06f) };
	}
	// The eyes are there before the head is.
	const FVector2f Ahead = Moves->Eyes / 42.f;
	const FVector2D To(FMath::Clamp(LookTo.X + Ahead.X, -0.8f, 0.8f), FMath::Clamp(LookTo.Y + Ahead.Y, -0.6f, 0.6f));
	Look = FVector2f(FMath::Vector2DInterpTo(FVector2D(Look), To, DeltaSeconds, 30.f));
}

void FZwFaceProxy::PreUpdate(UAnimInstance* Instance, float DeltaSeconds)
{
	FAnimInstanceProxy::PreUpdate(Instance, DeltaSeconds);
	const UZwFace* From = CastChecked<UZwFace>(Instance);
	Curves.Reset();
	if (!From->bShown) return;
	int32 At = 0;
	static TArray<FName> Names;
	const auto Put = [this, &At](const TCHAR* Name, std::initializer_list<const TCHAR*> Sides, float Value)
	{
		for (const TCHAR* Side : Sides)
		{
			// Made once: this runs for every face in every picture.
			if (!Names.IsValidIndex(At)) Names.Add(FName(FString::Printf(TEXT("CTRL_expressions_%s%s"), Name, Side)));
			Curves.Emplace(Names[At++], FMath::Clamp(Value, 0.f, 1.f));
		}
	};
	const float Open = From->Open, Wide = FMath::Max(0.f, From->Shape) * Open, Round = FMath::Max(0.f, -From->Shape) * Open;
	Put(TEXT("jawOpen"), { TEXT("") }, Open * 0.42f);
	Put(TEXT("mouthLowerLipDepress"), { TEXT("L"), TEXT("R") }, Open * 0.35f + Wide * 0.2f);
	Put(TEXT("mouthUpperLipRaise"), { TEXT("L"), TEXT("R") }, Open * 0.18f);
	Put(TEXT("mouthStretch"), { TEXT("L"), TEXT("R") }, Wide * 0.3f);
	Put(TEXT("mouthFunnel"), { TEXT("UL"), TEXT("UR"), TEXT("DL"), TEXT("DR") }, Round * 0.5f);
	Put(TEXT("mouthLipsPurse"), { TEXT("UL"), TEXT("UR"), TEXT("DL"), TEXT("DR") }, Round * 0.25f);
	Put(TEXT("browRaiseIn"), { TEXT("L"), TEXT("R") }, Open * 0.12f);
	Put(TEXT("browRaiseOuter"), { TEXT("L"), TEXT("R") }, Open * 0.1f);
	Put(TEXT("eyeBlink"), { TEXT("L"), TEXT("R") }, From->Lids);
	Put(TEXT("eyeLookLeft"), { TEXT("L"), TEXT("R") }, -From->Look.X);
	Put(TEXT("eyeLookRight"), { TEXT("L"), TEXT("R") }, From->Look.X);
	Put(TEXT("eyeLookUp"), { TEXT("L"), TEXT("R") }, From->Look.Y);
	Put(TEXT("eyeLookDown"), { TEXT("L"), TEXT("R") }, -From->Look.Y);
}

bool FZwFaceProxy::Evaluate(FPoseContext& Output)
{
	Follow.Evaluate_AnyThread(Output);
	for (const TPair<FName, float>& Curve : Curves) Output.Curve.Set(Curve.Key, Curve.Value);
	return true;
}
