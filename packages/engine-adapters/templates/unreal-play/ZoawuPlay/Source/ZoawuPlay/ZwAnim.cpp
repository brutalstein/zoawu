#include "ZwAnim.h"
#include "Animation/AnimSequence.h"
#include "AnimationRuntime.h"
#include "CollisionQueryParams.h"
#include "Components/SkeletalMeshComponent.h"
#include "Engine/StaticMesh.h"
#include "Engine/World.h"
#include "Camera/PlayerCameraManager.h"
#include "GameFramework/PlayerController.h"
#include "GameFramework/Pawn.h"
#include "Engine/SkeletalMesh.h"

namespace
{
	UAnimSequence* Clip(const FString& Path)
	{
		UAnimSequence* Sequence = Path.IsEmpty() ? nullptr : LoadObject<UAnimSequence>(nullptr, *Path);
		return Sequence && Sequence->GetPlayLength() > 0 ? Sequence : nullptr;
	}

	/**
	 * cm in a second that somebody goes with the steps of a clip: as fast as the foot that stands goes back under the body.
	 * The root tells it only in some clips, and not always the truth.
	 */
	float SpeedOf(const UAnimSequence* Sequence, float Otherwise)
	{
		if (!Sequence || Sequence->GetPlayLength() <= 0) return Otherwise;
		constexpr int32 Parts = 48;
		const float Step = Sequence->GetPlayLength() / Parts;
		TArray<FVector> Balls[2];
		double Ground = MAX_dbl;
		for (int32 i = 0; i <= Parts; ++i) for (int32 Side = 0; Side < 2; ++Side)
		{
			Balls[Side].Add(ZwBeside(Sequence, FMath::Min(i * Step, Sequence->GetPlayLength()), Side ? TEXT("ball_r") : TEXT("ball_l"), TEXT("root")).GetLocation());
			Ground = FMath::Min(Ground, Balls[Side].Last().Z);
		}
		TArray<float> Speeds;
		for (int32 i = 0; i < Parts; ++i) for (const TArray<FVector>& Ball : Balls) if (FMath::Max(Ball[i].Z, Ball[i + 1].Z) < Ground + 2) Speeds.Add(FVector::Dist2D(Ball[i], Ball[i + 1]) / Step);
		if (Speeds.Num() < 4) return Otherwise;
		Speeds.Sort();
		return Speeds[Speeds.Num() / 2] > 20 ? Speeds[Speeds.Num() / 2] : Otherwise;
	}

	/** How many pairs of steps a clip has, when the left foot is highest, and what a pair covers. */
	FZwStride StrideOf(const UAnimSequence* Sequence, float Otherwise)
	{
		FZwStride Found;
		if (!Sequence || Sequence->GetPlayLength() <= 0) return Found;
		// The foot goes to and fro once for each pair of steps, and that is the strongest wave in its way.
		constexpr int32 Parts = 96;
		TArray<FVector> Way;
		for (int32 i = 0; i < Parts; ++i) Way.Add(ZwBeside(Sequence, Sequence->GetPlayLength() * i / Parts, TEXT("ball_l"), TEXT("root")).GetLocation());
		const auto Wave = [&](int32 Times, int32 Axis)
		{
			FVector2D Sum = FVector2D::ZeroVector;
			for (int32 i = 0; i < Parts; ++i) { const double At = 2 * PI * Times * i / Parts; Sum += FVector2D(FMath::Cos(At), FMath::Sin(At)) * Way[i][Axis]; }
			return Sum;
		};
		double Most = 0;
		for (int32 Times = 1; Times <= 6; ++Times)
		{
			const double Strong = Wave(Times, 0).SizeSquared() + Wave(Times, 1).SizeSquared();
			if (Strong > Most) { Most = Strong; Found.Times = Times; }
		}
		// Where it is highest: the middle of its step.
		const FVector2D High = Wave(Found.Times, 2);
		Found.Starts = FMath::Frac(FMath::Atan2(High.Y, High.X) / (2 * PI) + 1) / Found.Times;
		Found.Covers = SpeedOf(Sequence, Otherwise) * Sequence->GetPlayLength() / Found.Times;
		return Found;
	}

	/** Where something lies in a right hand that closes as in this clip, with its top on the side of the thumb. */
	FTransform InHand(const UAnimSequence* Sequence, const UStaticMesh* Mesh, const FZwHold& How)
	{
		const FName Hand = TEXT("hand_r");
		const auto At = [&](const TCHAR* Bone) { return ZwBeside(Sequence, Sequence->GetPlayLength() / 2, Bone, Hand).GetLocation(); };
		const FVector Thumb = At(TEXT("thumb_03_r")), Middle = At(TEXT("middle_02_r")), Upright = At(TEXT("index_01_r")) - At(TEXT("pinky_01_r"));
		const FQuat Turned = FRotationMatrix::MakeFromZX(Upright, Thumb - Middle).ToQuat() * How.Turn.Quaternion();
		const FBox Box = Mesh->GetBoundingBox();
		const FVector Held(Box.GetCenter().X, Box.GetCenter().Y, FMath::Lerp(Box.Min.Z, Box.Max.Z, How.Up));
		return FTransform(Turned, (Thumb + Middle) / 2 - Turned.RotateVector(Held * How.Scale), FVector(How.Scale));
	}
}

void UZwClips::Load(const FZwMoves& Moves)
{
	Ways.Reset();
	Acts.Reset();
	const auto LoadSet = [](const TArray<FString>& Paths, TArray<TObjectPtr<UAnimSequence>>& Out)
	{
		bool bWhole = Paths.Num() == 8;
		UAnimSequence* First = nullptr;
		for (const FString& Path : Paths)
		{
			UAnimSequence* Each = Clip(Path);
			if (Each && !First) First = Each;
			if (!Each) bWhole = false;
			Out.Add(Each);
		}
		if (bWhole) return;
		Out.Reset();
		if (First) Out.Add(First);
	};
	for (const auto& [Name, From] : Moves.Ways)
	{
		FZwGait& To = Ways.Add(Name);
		for (const FString& Path : From.Idle) if (UAnimSequence* Each = Clip(Path)) To.Idle.Add(Each);
		for (const FString& Path : From.Breaks) if (UAnimSequence* Each = Clip(Path)) To.Breaks.Add(Each);
		LoadSet(From.Walk, To.Walk);
		LoadSet(From.Jog, To.Jog);
		if (!To.Idle.Num() && !To.Walk.Num()) { Ways.Remove(Name); continue; }
		To.WalkSpeed = SpeedOf(To.Walk.Num() ? To.Walk[0] : nullptr, 160);
		To.bGrips = From.Grips && To.Idle.Num();
		// Where a level weapon points, beside the hand that holds it: ahead, as whoever was recorded stands with it.
		if (To.bGrips) To.Barrel = ZwBeside(To.Idle[0], 0, TEXT("hand_r"), TEXT("root")).InverseTransformVectorNoScale(FVector::YAxisVector);
		if (To.bGrips) To.Grip = ZwBeside(To.Idle[0], 0, TEXT("hand_l"), TEXT("hand_r"));
		To.JogSpeed = SpeedOf(To.Jog.Num() ? To.Jog[0] : nullptr, 420);
		const auto Measure = [](const TArray<TObjectPtr<UAnimSequence>>& Set, TArray<FZwStride>& Strides, float Otherwise)
		{
			FString Said;
			for (const UAnimSequence* Each : Set)
			{
				const FZwStride& Now = Strides.Add_GetRef(StrideOf(Each, Otherwise));
				Said += FString::Printf(TEXT(" %.0f(%d,%.2f)"), Now.Covers, Now.Times, Now.Starts);
			}
			return Said;
		};
		// Outside of the log line: what stands in one is only done while that log is on.
		const FString Walks = Measure(To.Walk, To.WalkStrides, To.WalkSpeed), Jogs = Measure(To.Jog, To.JogStrides, To.JogSpeed);
		UE_LOG(LogTemp, Verbose, TEXT("ZoawuPlay %s goes %.0f and %.0f cm in a second, two steps cover%s and%s"), *Name.ToString(), To.WalkSpeed, To.JogSpeed, *Walks, *Jogs);
	}
	for (const auto& [Name, From] : Moves.Acts)
	{
		if (UAnimSequence* Sequence = Clip(From.Clip))
		{
			FZwClip& To = Acts.Add(Name);
			To.Sequence = Sequence;
			To.bLoop = From.Loop;
			To.bUpper = From.Upper;
			To.bSeat = From.Seat;
			To.bBack = From.Back;
			for (const FString& Path : From.Or) if (UAnimSequence* Other = Clip(Path)) To.Or.Add(Other);
			To.Held = From.Hold.Mesh.IsEmpty() ? nullptr : LoadObject<UStaticMesh>(nullptr, *From.Hold.Mesh);
			if (To.Held) To.Hold = InHand(Sequence, To.Held, From.Hold);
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
	Choose(Next, *Found);
	Next.Rate = Rate;
	return Next.Clip.Sequence->GetPlayLength() / FMath::Max(Rate, 0.01f);
}

void UZwAnim::Choose(FPlaying& To, const FZwClip& From) const
{
	To.Clip = From;
	if (const int32 Mine = FMath::FloorToInt32(Nature * (From.Or.Num() + 1)); From.Or.IsValidIndex(Mine - 1)) To.Clip.Sequence = From.Or[Mine - 1];
	// People who do the same thing do not do it in step.
	if (From.bLoop) To.Time = FMath::FRand() * To.Clip.Sequence->GetPlayLength();
}

void UZwAnim::Stand(FStanding& My, const FZwGait& From, float Moving, float DeltaSeconds) const
{
	// Whoever has walked stands anew.
	if (Moving >= 1 || !From.Idle.Num()) { My = FStanding(); return; }
	const auto Own = [&]
	{
		return FMath::FRand() < 0.5f ? FMath::Clamp(FMath::FloorToInt32(Nature * From.Idle.Num()), 0, From.Idle.Num() - 1) : FMath::RandHelper(From.Idle.Num());
	};
	if (!My.Is)
	{
		My.Is = From.Idle[Own()];
		My.Time = FMath::FRand() * My.Is->GetPlayLength() * 0.7f;
		My.Stays = FMath::FRandRange(5.f, 18.f);
		My.Into = 1;
		My.Was = nullptr;
		My.bBreak = false;
	}
	const float Length = My.Is->GetPlayLength();
	// A body takes about a second to put its weight elsewhere, never more than a short clip has left.
	const float Cross = FMath::Min(1.1f, Length * 0.3f);
	My.Time += DeltaSeconds;
	My.WasTime += DeltaSeconds;
	My.Stays -= DeltaSeconds;
	My.Into = My.Over > KINDA_SMALL_NUMBER ? FMath::Min(1.f, My.Into + DeltaSeconds / My.Over) : 1.f;
	if (My.Into >= 1) My.Was = nullptr;
	// Nobody sees them: keep one idle running without breaks or crossfades.
	if (!bSeen && !My.bBreak && My.Into >= 1)
	{
		My.Time = FMath::Fmod(My.Time, Length);
		return;
	}
	// A clip too short for a crossfade loops in place instead of blending against its own frozen end.
	if (Cross < 0.05f && My.Into >= 1 && !My.bBreak)
	{
		My.Time = FMath::Fmod(My.Time, Length);
		if (My.Stays > 0 || !bSeen || From.Idle.Num() + From.Breaks.Num() <= 1) return;
	}
	const bool bEnds = My.Time >= Length - Cross, bCalm = bSeen && Moving < 0.05f && bStands && !bSits && !IsActing() && !bArmed;
	const bool bShifts = My.bBreak ? bEnds || !bCalm : bSeen && My.Stays <= 0 && From.Idle.Num() + From.Breaks.Num() > 1;
	if (My.Into < 1 || (!bEnds && !bShifts)) return;
	const UAnimSequence* Next = My.Is;
	bool bBreaks = false;
	if (bShifts)
	{
		bBreaks = !My.bBreak && bCalm && From.Breaks.Num() && FMath::FRand() < 0.35f;
		if (bBreaks) Next = From.Breaks[FMath::RandHelper(From.Breaks.Num())];
		else
		{
			int32 Pick = Own();
			if (From.Idle.Num() > 1 && From.Idle[Pick] == My.Is) Pick = (Pick + 1) % From.Idle.Num();
			Next = From.Idle[Pick];
		}
		My.Stays = FMath::FRandRange(8.f, 25.f);
	}
	const float LeftOver = FMath::Max(Length - My.Time, 0.f), Cap = My.bBreak && !bCalm ? 0.35f : 1.1f;
	My.Was = My.Is;
	My.WasTime = FMath::Min(My.Time, Length);
	My.Is = Next;
	My.bBreak = bBreaks;
	My.Time = My.Into = 0;
	My.Over = FMath::Clamp(FMath::Min(LeftOver > 0.05f ? LeftOver : 0.2f, Next->GetPlayLength() * 0.3f), 0.05f, Cap);
}

void UZwAnim::Gait(const FZwGait& From, FStanding& My, float Share, float DeltaSeconds)
{
	const float Speed = Going.Size();
	const bool bWalks = From.Walk.Num() > 0;
	// Slower than the clip means shorter steps as well as fewer: standing takes a part of them.
	const float Moving = !bWalks ? 0.f : !From.Idle.Num() ? 1.f : FMath::Sqrt(FMath::Clamp(Speed / FMath::Max(From.WalkSpeed, 1.f), 0.f, 1.f));
	const bool bJogs = From.Jog.Num() > 0 && From.JogSpeed > From.WalkSpeed;
	const float Fast = bWalks && bJogs ? FMath::Clamp((Speed - From.WalkSpeed) / (From.JogSpeed - From.WalkSpeed), 0.f, 1.f) : 0;
	Stand(My, From, Moving, DeltaSeconds);
	if (My.Is)
	{
		const float Into = My.Was ? FMath::SmoothStep(0.f, 1.f, My.Into) : 1.f, Still = Share * (1 - Moving);
		if (Still * Into > 0.0001f) Steps.Add({ My.Is, FMath::Min(My.Time, My.Is->GetPlayLength()), Still * Into, false });
		if (Into < 1 && My.Was && Still * (1 - Into) > 0.0001f) Steps.Add({ My.Was, FMath::Min(My.WasTime, My.Was->GetPlayLength()), Still * (1 - Into), false });
	}
	const auto Lay = [&](const TArray<TObjectPtr<UAnimSequence>>& Set, const TArray<FZwStride>& Strides, float Weight)
	{
		if (Weight <= 0.0001f || !Set.Num()) return;
		const bool bAll = Set.Num() == 8;
		const int32 Count = bAll ? 8 : 1;
		float Sum = 0;
		for (int32 i = 0; i < Count; ++i)
		{
			const float Dir = bAll ? Toward[i] : 1;
			if (Set[i] && Dir >= 0.005f) Sum += Dir;
		}
		if (Sum <= 0) return;
		for (int32 i = 0; i < Count; ++i)
		{
			const float Dir = bAll ? Toward[i] : 1;
			const UAnimSequence* Sequence = Set[i];
			if (!Sequence || Dir < 0.005f) continue;
			const float Part = Dir / Sum;
			Stride += Weight * Part * Strides[i].Covers;
			// The left foot is lifted in all of them at once.
			Steps.Add({ Sequence, static_cast<float>(FMath::Frac(Phase / Strides[i].Times + Strides[i].Starts)) * Sequence->GetPlayLength(), Weight * Part, false });
		}
	};
	Lay(From.Walk, From.WalkStrides, Share * Moving * (1 - Fast));
	Lay(From.Jog, From.JogStrides, Share * Moving * Fast);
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
	static const FName Unarmed(TEXT("unarmed")), Sit(TEXT("sit"));
	const FName Wanted = Clips->Ways.Contains(Way) ? Way : Unarmed;
	if (Wanted != Now)
	{
		if (Wanted == Before && Change < 1)
		{
			Swap(Before, Now);
			Swap(Left, Standing);
			Change = 1 - Change;
		}
		else
		{
			Before = Now;
			Now = Wanted;
			Left = Standing;
			Standing = FStanding();
			Change = Before.IsNone() ? 1 : 0;
		}
	}
	Change = FMath::Min(1.f, Change + DeltaSeconds * 5);
	if (Change >= 1) { Before = NAME_None; Left = FStanding(); }
	const FZwGait* To = Clips->Ways.Find(Now);
	const FZwGait* From = Clips->Ways.Find(Before);
	if (!To) return;

	// One clock for all steps, so that feet meet the ground together while the clips are mixed.
	// It runs as fast as the way under the feet goes by: what two steps of this mixture cover is known from the last frame.
	if (const float Speed = Going.Size(); Speed > 1)
	{
		if (Stride > 1) Phase += DeltaSeconds * FMath::Min(Speed / Stride, 2.6f);
		const float Heading = FMath::Fmod(FMath::RadiansToDegrees(FMath::Atan2(Going.Y, Going.X)) + 360, 360.f) / 45, Next = FMath::Frac(Heading);
		const int32 First = FMath::FloorToInt32(Heading) % 8;
		// Whoever turns back does not change the legs in one moment.
		const float Quick = Speed < 8 ? 1 : 1 - FMath::Exp(-11 * DeltaSeconds);
		for (int32 i = 0; i < 8; ++i) Toward[i] = FMath::Lerp(Toward[i], i == First ? 1 - Next : i == (First + 1) % 8 ? Next : 0.f, Quick);
	}
	Stride = 0;
	if (From && Change < 1) Gait(*From, Left, 1 - Change, DeltaSeconds);
	Gait(*To, Standing, From && Change < 1 ? Change : 1, DeltaSeconds);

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
	if (bSits && !Seat.Clip.Sequence) if (const FZwClip* Found = Clips->Acts.Find(Sit)) Choose(Seat, *Found);
	if (Seat.Clip.Sequence)
	{
		Seat.Time = FMath::Fmod(Seat.Time + DeltaSeconds, FMath::Max(Seat.Clip.Sequence->GetPlayLength(), 0.01f));
		Seat.Weight = FMath::FInterpConstantTo(Seat.Weight, bSits ? 1.f : 0.f, DeltaSeconds, 2.2f);
	}
	Feel(DeltaSeconds);
}

void UZwAnim::ReachFor(int32 Hand, const FVector& At, float Seconds)
{
	Arms[Hand].At = At;
	Arms[Hand].Since = 0;
	Arms[Hand].Seconds = Seconds;
	Arms[Hand].bActs = true;
}

void UZwAnim::Keep(int32 Hand, const FVector& At)
{
	Arms[Hand].At = At;
	Arms[Hand].bKept = true;
}

const FZwGauge& UZwAnim::Gauge() { return Sum = GetProxyOnGameThread<FZwAnimProxy>().Body.Gauge; }

void UZwAnim::Feel(float DeltaSeconds)
{
	const USkeletalMeshComponent* Mesh = GetSkelMeshComponent();
	const APawn* Pawn = Walker ? Walker.Get() : TryGetPawnOwner();
	if (!Mesh || !Pawn) return;
	const FZwBody& Body = GetProxyOnGameThread<FZwAnimProxy>().Body;
	Eyes = Body.Ahead;
	Sense = FZwSense();
	Sense.Root = Mesh->GetComponentTransform();
	Sense.Velocity = Pawn->GetVelocity();
	Sense.DeltaSeconds = DeltaSeconds;
	Sense.bStands = bStands;
	Sense.LookAt = LookAt;
	Sense.Look = Look;
	Sense.Nature = Nature;

	// The ground is looked for where somebody may see the feet.
	static const FName FeetTag(TEXT("ZwFeet"));
	const float Under = Sense.Root.GetLocation().Z - 1;
	FCollisionQueryParams Without(FeetTag, false, Pawn);
	Without.AddIgnoredActor(Mesh->GetOwner()); // a dressed body is an actor of its own, with shoes to stand on
	const FCollisionObjectQueryParams Hard(FCollisionObjectQueryParams::InitType(ECC_TO_BITFIELD(ECC_WorldStatic) | ECC_TO_BITFIELD(ECC_WorldDynamic)));
	const auto Below = [&](const FVector& At, float From, float To, FHitResult& Hit)
	{
		return GetWorld()->LineTraceSingleByObjectType(Hit, FVector(At.X, At.Y, Under + From), FVector(At.X, At.Y, Under + To), Hard, Without) && !Hit.bStartPenetrating && Hit.ImpactNormal.Z > 0.6f;
	};
	const APlayerController* Player = GetWorld()->GetFirstPlayerController();
	const float Away = Player && Player->PlayerCameraManager ? FVector::Dist(Player->PlayerCameraManager->GetCameraLocation(), Sense.Root.GetLocation()) : 0;
	// The mesh that leads a dressed body is not drawn itself, only the parts beside it are.
	bSeen = Away < 3500 && Mesh->GetOwner()->WasRecentlyRendered(0.3f);
	bClose = bSeen && Away < 1800;
	for (int32 i = 0; i < 2; ++i)
	{
		FHitResult Hit;
		const bool bFound = bStands && bSeen && !Body.Feet[i].IsZero() && Below(Body.Feet[i], 38, -38, Hit);
		Sense.Floor[i] = bFound ? Hit.ImpactPoint.Z : Under;
		Sense.Slope[i] = bFound ? Hit.ImpactNormal : FVector::UpVector;
	}
	const bool bSeatedNow = bSits || (IsActing() && Playing.Last().Clip.bSeat);
	if (!bSeatedNow) { bSeat = false; SeatHigh = SeatFor = 0; }
	else if (!Body.Hips.IsZero() && (!bSeat || SeatFor < 3 || FVector::DistSquared2D(Sense.Root.GetLocation(), SeatFrom) > 100.f))
	{
		// The seat stays put once somebody sits on it: until then the hips are still on their way down.
		FHitResult Hit;
		SeatHigh = Below(Body.Hips, 85, 22, Hit) ? Hit.ImpactPoint.Z - Under : 0;
		SeatFrom = Sense.Root.GetLocation();
		SeatFor += DeltaSeconds;
		bSeat = true;
	}
	Sense.Seat = SeatHigh;

	const FZwGait* Weapon = nullptr;
	for (const auto& [Name, Each] : Clips->Ways) if (Each.bGrips) Weapon = &Each;
	// What the hands do otherwise, such as loading, is in the clip of the act. A recoil only shakes them.
	const bool bBusy = Playing.ContainsByPredicate([](const FPlaying& Each) { return Each.Target > 0 && !Each.Clip.Sequence->IsValidAdditive(); });
	const auto To = [&](float& Value, bool bOn, float Rate) { Value = FMath::FInterpConstantTo(Value, bOn ? 1.f : 0.f, DeltaSeconds, Rate); return FMath::SmoothStep(0.f, 1.f, Value); };
	Sense.Grips = To(Gripping, Weapon && bArmed && bAims && !bBusy, 5);
	Sense.Lowered = To(Lowered, Weapon && bArmed && !bAims && !bBusy, 4);
	Sense.Pitch = Pitch * To(Out, bArmed && bAims, 6);
	Sense.Aims = FMath::SmoothStep(0.f, 1.f, Out);
	if (Weapon) { Sense.Grip = Weapon->Grip; Sense.Barrel = Weapon->Barrel; }

	for (int32 i = 0; i < 2; ++i)
	{
		FArm& Arm = Arms[i];
		float Want = Arm.bKept;
		if (Arm.Seconds > 0)
		{
			// Two fifths of the time to get there, one there, and the rest to come back.
			const float Part = (Arm.Since += DeltaSeconds) / Arm.Seconds;
			Want = FMath::Min(Part / 0.4f, (1 - Part) / 0.4f);
			// What the clip has left to show would hold the hand up.
			if (Part > 0.6f && Arm.bActs) { Arm.bActs = false; Act(NAME_None); }
			if (Part >= 1) Arm.Seconds = 0;
		}
		Arm.bKept = false;
		Arm.Weight = FMath::FInterpConstantTo(Arm.Weight, FMath::Clamp(Want, 0.f, 1.f), DeltaSeconds, 5);
		Sense.Reach[i] = Arm.At;
		// A hand on a weapon reaches for nothing else, or it takes the barrel off the mark.
		Sense.Reaches[i] = FMath::SmoothStep(0.f, 1.f, Arm.Weight) * (1 - Sense.Grips);
	}
}

void FZwAnimProxy::PreUpdate(UAnimInstance* Instance, float DeltaSeconds)
{
	FAnimInstanceProxy::PreUpdate(Instance, DeltaSeconds);
	const UZwAnim* From = CastChecked<UZwAnim>(Instance);
	Steps = From->Steps;
	Sense = From->Sense;
	Fingers = {};
	Over.Reset();
	Loose = FMath::Lerp(0.3f, 0.45f, From->Nature) * (1 - Sense.Grips);
	for (const auto& Each : From->Playing) if (Each.Clip.Sequence && !Each.Clip.Sequence->IsValidAdditive()) Loose *= 1 - FMath::Clamp(Each.Weight, 0.f, 1.f);
	// Fingers cost a pose of their own, and nobody sees them from further away.
	if (!From->bClose) Loose = 0;
	if (From->Clips) for (const auto& [Name, Each] : From->Clips->Ways)
	{
		if (!Each.bGrips || !Each.Idle.Num()) continue;
		// Whatever a hand closes on, it closes about as it does on a weapon.
		if (From->bClose) Fingers = { Each.Idle[0], 0, FMath::Max(Sense.Lowered, Sense.Reaches[1] * 0.6f) };
		// Somebody aims who moves in another way, such as low: the arms are those of the weapon.
		if (Sense.Grips > 0 && Name != From->Now) Over.Add({ Each.Idle[0], 0, Sense.Grips, true, true });
	}
	if (const float Sits = FMath::SmoothStep(0.f, 1.f, From->Seat.Weight); Sits > 0) Over.Add({ From->Seat.Clip.Sequence, From->Seat.Time, Sits, false });
	for (const UZwAnim::FPlaying& Each : From->Playing)
	{
		const float Length = Each.Clip.Sequence->GetPlayLength(), Time = FMath::Min(Each.Time, Length);
		Over.Add({ Each.Clip.Sequence, Each.Clip.bBack ? Length - Time : Time, FMath::SmoothStep(0.f, 1.f, Each.Weight), Each.Clip.bUpper || (From->bSits && !Each.Clip.bSeat), From->bSits && !Each.Clip.bSeat });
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

	if (MaskSerial != Bones.GetSerialNumber() || SpineMask.Num() != Output.Pose.GetNumBones())
	{
		static const FName SpineName(TEXT("spine_01")), HandLName(TEXT("hand_l")), HandRName(TEXT("hand_r"));
		MaskSerial = Bones.GetSerialNumber();
		const auto FindBone = [&](FName Name)
		{
			const int32 At = Bones.GetPoseBoneIndexForBoneName(Name);
			return At == INDEX_NONE ? FCompactPoseBoneIndex(INDEX_NONE) : Bones.MakeCompactPoseIndex(FMeshPoseBoneIndex(At));
		};
		SpineBone = FindBone(SpineName);
		const FCompactPoseBoneIndex HandL = FindBone(HandLName), HandR = FindBone(HandRName);
		const int32 NumBones = Output.Pose.GetNumBones();
		SpineMask.Init(false, NumBones);
		HandLMask.Init(false, NumBones);
		HandRMask.Init(false, NumBones);
		for (const FCompactPoseBoneIndex Bone : Output.Pose.ForEachBoneIndex())
		{
			const int32 Idx = Bone.GetInt();
			if (SpineBone != INDEX_NONE && (Bone == SpineBone || Bones.BoneIsChildOf(Bone, SpineBone))) SpineMask[Idx] = true;
			if (HandL != INDEX_NONE && Bones.BoneIsChildOf(Bone, HandL)) HandLMask[Idx] = true;
			if (HandR != INDEX_NONE && Bones.BoneIsChildOf(Bone, HandR)) HandRMask[Idx] = true;
		}
	}
	const FCompactPoseBoneIndex From = SpineBone;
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
		if (Layer.bLevel && From != INDEX_NONE)
		{
			const auto Hips = [&](const FCompactPose& Pose) { FQuat Sum = FQuat::Identity; for (FCompactPoseBoneIndex At = Bones.GetParentBoneIndex(From); At != INDEX_NONE; At = Bones.GetParentBoneIndex(At)) Sum = Pose[At].GetRotation() * Sum; return Sum; };
			Next.Pose[From].SetRotation((Hips(Output.Pose).Inverse() * Hips(Next.Pose) * Next.Pose[From].GetRotation()).GetNormalized());
		}
		for (const FCompactPoseBoneIndex Bone : Output.Pose.ForEachBoneIndex())
		{
			if (!Layer.bUpper || SpineMask[Bone.GetInt()]) Output.Pose[Bone].BlendWith(Next.Pose[Bone], Share);
		}
	}

	if (Fingers.Sequence && FMath::Max(Fingers.Weight, Loose) > 0)
	{
		FPoseContext Next(this);
		Sample(Fingers, Next.Pose, Next.Curve, Next.CustomAttributes);
		const auto Close = [&](const TBitArray<>& Mask, float Weight)
		{
			if (Weight > 0) for (const FCompactPoseBoneIndex Bone : Output.Pose.ForEachBoneIndex()) if (Mask[Bone.GetInt()]) Output.Pose[Bone].BlendWith(Next.Pose[Bone], Weight);
		};
		Close(HandRMask, FMath::Max(Fingers.Weight, Loose));
		Close(HandLMask, Loose);
	}
	Body.Solve(Output.Pose, Bones, Sense);
	Output.Pose.NormalizeRotations();
	return true;
}
