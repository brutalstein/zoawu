#include "ZwMind.h"
#include "ZwAnim.h"
#include "ZwGame.h"
#include "ZwHero.h"
#include "ZwPerson.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "Components/CapsuleComponent.h"
#include "Components/SkeletalMeshComponent.h"
#include "Camera/PlayerCameraManager.h"
#include "Kismet/GameplayStatics.h"
#include "NavigationSystem.h"
#include "Navigation/CrowdFollowingComponent.h"
#include "Navigation/PathFollowingComponent.h"

AZwMind::AZwMind(const FObjectInitializer& How)
	// People see each other coming: they give way early, and take a bend as a bend.
	: Super(How.SetDefaultSubobjectClass<UCrowdFollowingComponent>(TEXT("PathFollowingComponent")))
{
	PrimaryActorTick.bCanEverTick = true;
	bWantsPlayerState = false;
}

void AZwMind::Begin(AZwGame* InGame)
{
	Game = InGame;
	Me = Cast<AZwPerson>(GetPawn());
	if (!IsValid(Me)) return;
	LookIn = FMath::FRand() * 0.15f;
	if (UCrowdFollowingComponent* Ways = Cast<UCrowdFollowingComponent>(GetPathFollowingComponent()))
	{
		Ways->SetCrowdSeparation(true, false);
		Ways->SetCrowdSeparationWeight(1.5f, false);
		Ways->SetCrowdSlowdownAtGoal(true, false);
		Ways->SetCrowdAvoidanceQuality(ECrowdAvoidanceQuality::Good);
		// A bodyguard gives way to their charge, never the other way round.
		constexpr int32 Bodyguards = 2;
		if (!Me->Spec.Guards.IsNone()) Ways->SetAvoidanceGroup(Bodyguards, false);
		if (Game->Mission->People.ContainsByPredicate([this](const FZwPersonSpec& Each) { return Each.Guards == Me->Spec.Id; })) Ways->SetGroupsToIgnore(Bodyguards, false);
	}
}

void AZwMind::GetOn()
{
	const FVector Here = Me->GetActorLocation();
	if (Held % 6 == 3)
	{
		FHitResult Hit;
		const FVector Next = GetPathFollowingComponent()->GetCurrentTargetLocation();
		const UCapsuleComponent* Round = Me->GetCapsuleComponent();
		double Nearest = 1e4;
		for (const AZwPerson* Who : Game->People) if (Who != Me && Who->IsUp()) Nearest = FMath::Min(Nearest, FVector::Dist(Who->GetActorLocation(), Here));
		const bool bHit = GetWorld()->SweepSingleByChannel(Hit, Here, Here + (Next - Here).GetSafeNormal2D() * 40, FQuat::Identity, ECC_Pawn, Round->GetCollisionShape(-1), FCollisionQueryParams(FName(TEXT("ZwHeld")), false, Me));
		UE_LOG(LogTemp, Display, TEXT("ZoawuPlay %s is held up at %s before %s on the way to %s by %s, mode=%d wish=%.0f speed=%.0f of %.0f way=%d nearest=%.0f alone=%d act=%s input=%.2f base=%s root=%d"), *Me->Spec.Id.ToString(), *Here.ToCompactString(), bHit ? *GetNameSafe(Hit.GetActor()) : TEXT("nothing"), *Goal.ToCompactString(), *Next.ToCompactString(),
			static_cast<int32>(Me->GetCharacterMovement()->MovementMode), Me->GetCharacterMovement()->GetCurrentAcceleration().Size(), Me->GetVelocity().Size(), Me->GetCharacterMovement()->MaxWalkSpeed, static_cast<int32>(GetMoveStatus()), Nearest,
			bAlone, Me->Anim() ? *Me->Anim()->Acting().ToString() : TEXT("-"), Me->GetLastMovementInputVector().Size(), *GetNameSafe(Me->GetMovementBase()), Me->HasAnyRootMotion());
	}
	if (Held < 3 || (Held < 12 && Me->Body()->GetOwner()->WasRecentlyRendered(0.5f))) return;
	const FNavPathSharedPtr Way = GetPathFollowingComponent()->GetPath();
	const UNavigationSystemV1* Ground = UNavigationSystemV1::GetCurrent(GetWorld());
	if (!Ground) return;
	// Nor may anybody see them come out of nowhere. Whoever has been held up for long goes on all the same.
	const APlayerCameraManager* Lens = Held < 12 ? UGameplayStatics::GetPlayerCameraManager(this, 0) : nullptr;
	const auto IsWatched = [&](const FVector& Floor)
	{
		if (!Lens) return false;
		const FVector Eye = Lens->GetCameraLocation(), Chest = Floor + FVector(0, 0, 120);
		FCollisionQueryParams Without(FName(TEXT("ZwPut")), false, Me);
		Without.AddIgnoredActor(Game->Hero);
		if (Game->Hero->Skin) Without.AddIgnoredActor(Game->Hero->Skin);
		return FVector::DotProduct(Lens->GetCameraRotation().Vector(), (Chest - Eye).GetSafeNormal()) > 0.5f && !GetWorld()->LineTraceTestByChannel(Eye, Chest, ECC_Visibility, Without);
	};
	for (int32 i = FMath::Max<int32>(1, GetPathFollowingComponent()->GetNextPathIndex()); Way.IsValid() && i < Way->GetPathPoints().Num(); ++i)
	{
		FNavLocation There;
		const FVector To = Way->GetPathPoints()[i].Location;
		if (FVector::Dist2D(To, Here) < 120 || !Ground->ProjectPointToNavigation(To, There, FVector(100, 100, 200)) || IsWatched(There.Location)) continue;
		if (Put(There.Location)) return;
	}
	// No way leads from here, such as from between a table and its chairs.
	const FVector Feet = Here - FVector(0, 0, Me->GetCapsuleComponent()->GetScaledCapsuleHalfHeight());
	if (const FVector Free = Me->WayNear(Feet); FVector::Dist2D(Free, Feet) > 20)
	{
		StopMovement();
		Held = 0;
		Goal = FVector::ZeroVector;
		Me->Settle(Free, Me->GetActorRotation().Yaw, false);
	}
	// Nor from anywhere near. They have been gone long enough to be where they were going.
	else if (FNavLocation There; Held >= 24 && Ground->ProjectPointToNavigation(Goal, There, FVector(150, 150, 200))) Put(There.Location);
}

bool AZwMind::Put(const FVector& Floor)
{
	// A roof is ground too, but no way leads there.
	if (!Me->HasWay(Floor)) return false;
	const FVector Here = Me->GetActorLocation(), At = Floor + FVector(0, 0, Me->GetCapsuleComponent()->GetScaledCapsuleHalfHeight() + 3);
	StopMovement();
	if (!Me->TeleportTo(At, Me->GetActorRotation())) return false;
	// Where there is no room, the engine looks for some, and finds it on the roof or on a table.
	if (const FVector Moved = Me->GetActorLocation() - At; FMath::Abs(Moved.Z) > 20 || !Me->HasWay(Floor + Moved))
	{
		UE_LOG(LogTemp, Verbose, TEXT("ZoawuPlay %s has no room at %s: found some %s away"), *Me->Spec.Id.ToString(), *Floor.ToCompactString(), *Moved.ToCompactString());
		Me->SetActorLocation(Here, false, nullptr, ETeleportType::TeleportPhysics);
		return false;
	}
	Held = 0;
	Goal = FVector::ZeroVector;
	Me->RefreshPose();
	return true;
}

bool AZwMind::Go(const FVector& Where, float Speed, float Near, const AZwPerson* Moving)
{
	if (Me->IsSettling()) return false;
	if (Me->bSeated)
	{
		// Up from the seat first, to where a way begins.
		const FVector Here = Me->GetActorLocation() - FVector(0, 0, Me->GetCapsuleComponent()->GetScaledCapsuleHalfHeight());
		Goal = FVector::ZeroVector;
		Me->Settle(Me->WayNear(Here), (Where - Here).Rotation().Yaw, false);
		return false;
	}
	Me->GetCharacterMovement()->MaxWalkSpeed = Speed;
	if (Me->bAims) Me->Aim(false);
	// Right above it, on another floor, is not there.
	if (FVector::Dist2D(Me->GetActorLocation(), Where) < Near + 20 && FMath::Abs(Me->GetActorLocation().Z - Where.Z) < 220)
	{
		StopMovement();
		Me->PassedBy();
		return true;
	}
	const FVector Here = Me->GetActorLocation();
	const double Now = GetWorld()->GetTimeSeconds();
	const bool bNew = !Goal.Equals(Where, 40);
	const bool bSame = Moving && Following.Get() == Moving && !Goal.IsZero();
	// Only reset stuck tracking for a new destination, never while trailing the same moving person.
	if (Goal.IsZero() || (bNew && !bSame)) { Mark = Here; MarkedAt = Now; Held = 0; bFailed = false; }
	// Now and then the crowd leaves somebody standing, before each other in a door or before nothing at all: then they take their way by themselves for a while.
	if (Now - MarkedAt > 0.8) Alone = Now + 3;
	if (const bool bNow = Now < Alone; bNow != bAlone)
	{
		bAlone = bNow;
		StopMovement();
		if (UCrowdFollowingComponent* Ways = Cast<UCrowdFollowingComponent>(GetPathFollowingComponent())) Ways->SetCrowdSimulationState(bNow ? ECrowdSimulationState::ObstacleOnly : ECrowdSimulationState::Enabled);
	}
	// A moving person can lead us a little way before we work out a new way to them.
	const bool bWait = bSame && Now < WayIn;
	if (bFailed && Now < WayIn) return true;
	if ((!bWait && bNew) || GetMoveStatus() == EPathFollowingStatus::Idle)
	{
		Goal = Where;
		Following = Moving;
		WayIn = Now + 0.25;
		if (Me->Anim() && Me->Anim()->IsActing()) Me->Do(NAME_None);
		// On this floor and not on the roof above it: the engine looks for ground 250 cm up, and then somebody climbs.
		FNavLocation Floor;
		const UNavigationSystemV1* Ground = UNavigationSystemV1::GetCurrent(GetWorld());
		const FVector Low = Where - FVector(0, 0, 45);
		const bool bFloor = Ground && (Ground->ProjectPointToNavigation(Low, Floor, FVector(50, 50, 100)) || Ground->ProjectPointToNavigation(Low, Floor, FVector(200, 200, 100)));
		const EPathFollowingRequestResult::Type Result = bFloor ? MoveToLocation(Floor.Location, Near, true, true, false) : EPathFollowingRequestResult::Failed;
		if (Result == EPathFollowingRequestResult::AlreadyAtGoal) { Me->PassedBy(); return true; }
		bFailed = Result == EPathFollowingRequestResult::Failed;
		if (bFailed) return true;
	}
	if (FVector::Dist2D(Here, Mark) > 40)
	{
		Mark = Here;
		MarkedAt = Now;
		Held = 0;
		Me->PassedBy();
	}
	else if (Now - MarkedAt > 2)
	{
		// Somebody has the place: beside it will do. Somebody is in the way: past them.
		if (FVector::Dist2D(Here, Where) < Near + 150 && FMath::Abs(Here.Z - Where.Z) < 220) { StopMovement(); return true; }
		Me->PassBy();
		MarkedAt = Now;
		++Held;
		GetOn();
	}
	return false;
}

void AZwMind::Face(const FVector& Where, float DeltaSeconds)
{
	// Whoever sits turns the head only.
	if (Me->bSeated || Me->IsSettling()) return;
	const FRotator To(0, (Where - Me->GetActorLocation()).Rotation().Yaw, 0);
	Me->SetActorRotation(FMath::RInterpTo(Me->GetActorRotation(), To, DeltaSeconds, 5));
	SetControlRotation(Me->GetActorRotation());
}

bool AZwMind::Sees(const FVector& Point, const AActor* Of, float Far) const
{
	if (!IsValid(Me)) return false;
	// Reject by actor place before paying for a head socket lookup.
	if (FVector::DistSquared(Me->GetActorLocation(), Point) > FMath::Square(Far + 120.f)) return false;
	const FVector Eyes = Me->Eyes();
	const FVector To = Point - Eyes;
	if (To.SizeSquared() > FMath::Square(Far)) return false;
	// Close by, people feel who stands beside them.
	const float Wide = To.Size() < 180 ? 0.0f : 0.45f;
	if (FVector::DotProduct(Me->GetActorForwardVector(), To.GetSafeNormal()) < Wide) return false;
	FCollisionQueryParams Without(FName(TEXT("ZwSee")), false, Me);
	if (Me->Skin) Without.AddIgnoredActor(Me->Skin);
	if (Of) Without.AddIgnoredActor(Of);
	if (const AZwPerson* Person = Cast<AZwPerson>(Of); Person && Person->Skin) Without.AddIgnoredActor(Person->Skin);
	return !GetWorld()->LineTraceTestByChannel(Eyes, Point, ECC_Visibility, Without);
}

void AZwMind::Turn(EZwMood To)
{
	if (Mood == To) return;
	if (Mood == EZwMood::Fight) Me->Draw(false);
	Mood = To;
	Since = 0;
	bThere = false;
	bFailed = false;
	bClear = true;
	AtSpot = NAME_None;
	Tends = nullptr;
	if (To == EZwMood::Warn || To == EZwMood::Fight) LookStep = LookIn = 0.15f;
	Goal = FVector::ZeroVector;
	Me->Do(NAME_None);
	Me->PassedBy();
	StopMovement();
}

void AZwMind::OnUnPossess()
{
	Me = nullptr;
	Super::OnUnPossess();
}

void AZwMind::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);
	if (!IsValid(Game) || !IsValid(Me) || !IsValid(Game->Hero) || Mood == EZwMood::Down || Game->IsOver()) return;
	Since += DeltaSeconds;
	if ((LookIn -= DeltaSeconds) <= 0)
	{
		// All the time since the last look, also where a picture takes longer than that.
		const float Passed = LookStep - LookIn;
		Look(Passed);
		LookIn = LookStep;
	}
	Live(DeltaSeconds);
}

namespace
{
	/** Who only looks out of place is spoken to first, and may still walk away. */
	bool IsMild(FName Why) { return Why == TEXT("private") || Why == TEXT("disguise"); }
}

void AZwMind::ShowOut()
{
	const FVector Here = Game->Hero->GetActorLocation();
	double Near = MAX_dbl;
	WayOut = FVector::ZeroVector;
	for (const FZwSpot& Each : Game->Mission->Spots)
	{
		const double Far = FVector::Dist2D(Each.At, Here) + 4 * FMath::Abs(Each.At.Z - Here.Z);
		if (Far >= Near) continue;
		const FZwZone* Zone = Game->ZoneAt(Each.At + FVector(0, 0, 90));
		if (!Zone || Zone->Rule == TEXT("public")) { Near = Far; WayOut = Each.At; }
	}
	OutFar = MAX_dbl;
	OutIn = 0;
	bLeaves = false;
}

bool AZwMind::Leaves()
{
	const double Now = GetWorld()->GetTimeSeconds();
	if (Now < OutIn) return bLeaves;
	OutIn = Now + 0.5;
	const UNavigationSystemV1* Ways = UNavigationSystemV1::GetCurrent(GetWorld());
	const FVector Feet = Game->Hero->GetActorLocation() - FVector(0, 0, Game->Hero->GetCapsuleComponent()->GetScaledCapsuleHalfHeight());
	double Far = 0;
	bLeaves = Ways && !WayOut.IsZero() && Ways->GetPathLength(Feet, WayOut, Far) == ENavigationQueryResult::Success && Far < OutFar - 40;
	if (bLeaves) OutFar = Far;
	return bLeaves;
}

void AZwMind::Look(float DeltaSeconds)
{
	AZwHero* Hero = Game->Hero;
	const bool bGuard = Me->Spec.Role == TEXT("guard");
	const double HeroFarSq = FVector::DistSquared(Me->GetActorLocation(), Hero->GetActorLocation());
	const bool bSees = HeroFarSq <= FMath::Square(3400.f) && Hero->IsUp() && !Hero->bHidden && (Sees(Hero->Eyes(), Hero, 3200) || Sees(Hero->Chest(), Hero, 3200));
	if (bSees)
	{
		if (Mood == EZwMood::Fight && Lost > 2.f) Game->CallGuards(Hero->GetActorLocation());
		LastSeen = Hero->GetActorLocation();
	}
	const FZwVerdict Verdict = bSees ? Game->Judge(Me) : FZwVerdict();
	if (Verdict.Rate > 0)
	{
		const float Far = static_cast<float>(FMath::Sqrt(HeroFarSq));
		float Close = FMath::GetMappedRangeValueClamped(FVector2f(250, 3000), FVector2f(2.2f, 0.25f), Far);
		// Who keeps low is noticed later, the more so at the edge of the eye.
		if (Hero->bIsCrouched && !Hero->bDrawn && (IsMild(Verdict.Why) || Verdict.Why == TEXT("hostile")))
		{
			const float Ahead = FVector::DotProduct(Me->GetActorForwardVector(), (Hero->GetActorLocation() - Me->GetActorLocation()).GetSafeNormal());
			Close *= FMath::GetMappedRangeValueClamped(FVector2f(0.45f, 0.95f), FVector2f(0.35f, 0.7f), Ahead);
		}
		if (Notice == 0 && Mood == EZwMood::Routine) Game->Sound(TEXT("noticed"), Me->GetActorLocation());
		Notice = FMath::Min(1.f, Notice + DeltaSeconds * Verdict.Rate * Close);
		Why = Verdict.Why;
		if (Notice >= 1 && Mood != EZwMood::Fight && Mood != EZwMood::Flee && Mood != EZwMood::Warn) Sure();
	}
	else Notice = FMath::Max(0.f, Notice - DeltaSeconds * 0.35f);
	Lost = bSees ? 0 : Lost + DeltaSeconds;

	if (Mood == EZwMood::Warn && bSees)
	{
		WarnWhy = Verdict.Why;
		WarnRate = Verdict.Rate;
	}
	else if (Mood == EZwMood::Fight)
	{
		// Nobody shoots through their own people: they come closer until the way is free.
		const FVector Eyes = Me->Eyes(), Chest = Hero->Chest();
		bClear = !Game->People.ContainsByPredicate([&](const AZwPerson* Who)
		{
			if (Who == Me || !Who->IsUp()) return false;
			return FMath::PointDistToSegment(Who->GetActorLocation(), Eyes, Chest) < 160 && FMath::PointDistToSegment(Who->Chest(), Eyes, Chest) < 60;
		});
	}

	bool bBodies = false;
	if (Mood != EZwMood::Fight && Mood != EZwMood::Flee)
	{
		for (AZwPerson* Body : Game->People)
		{
			if (Body->IsUp() || Body->bHidden || Body->bFound || Body == Me) continue;
			bBodies = true;
			if (!Sees(Body->GetActorLocation(), Body, 1800)) continue;
			Body->bFound = true;
			Game->BodyFound(Body, Me);
			Interest = Body->GetActorLocation();
			Turn(bGuard ? EZwMood::Search : EZwMood::Flee);
			break;
		}
	}
	// Far from the hero with no unfound bodies, eyes can check less often without missing them approaching.
	LookStep = !bBodies && Notice <= 0 && Mood != EZwMood::Warn && Mood != EZwMood::Fight && HeroFarSq > FMath::Square(3900.f) ? 0.5f : 0.15f;
}

void AZwMind::Sure()
{
	const bool bGuard = Me->Spec.Role == TEXT("guard");
	if (IsMild(Why))
	{
		Patience = 9;
		WarnWhy = Why;
		WarnRate = 1;
		Me->Bark(bGuard ? TEXT("leave") : TEXT("leave_staff"));
		ShowOut();
		Turn(EZwMood::Warn);
		return;
	}
	if (Why != TEXT("hunted")) Game->Provoke();
	Game->Seen(Me, Why);
	Alarm(LastSeen);
}

void AZwMind::Alarm(const FVector& At)
{
	if (Mood == EZwMood::Down) return;
	LastSeen = Interest = At;
	const bool bFights = Me->Spec.Role == TEXT("guard") && Me->Spec.Armed;
	if (bFights)
	{
		Lost = 0;
		if (Mood != EZwMood::Fight)
		{
			Me->Bark(TEXT("contact"));
			Turn(EZwMood::Fight);
		}
	}
	else if (Mood != EZwMood::Flee)
	{
		if (FMath::FRand() < 0.4f) Me->Bark(TEXT("help"));
		Turn(EZwMood::Flee);
	}
}

void AZwMind::HearNoise(const FVector& At, FName What, AZwPerson* By)
{
	if (Mood == EZwMood::Down || Mood == EZwMood::Fight || By == Me) return;
	const bool bGuard = Me->Spec.Role == TEXT("guard");
	if (What == TEXT("shot"))
	{
		if (By && By->Spec.Role == TEXT("guard") && !Game->IsHunted()) return;
		if (Mood == EZwMood::Flee) { Since = 0; return; }
		Interest = At;
		if (bGuard)
		{
			Me->Bark(TEXT("shots"));
			if (Mood == EZwMood::Search) { Since = 0; bThere = false; Goal = FVector::ZeroVector; Me->Do(NAME_None); StopMovement(); }
			else Turn(EZwMood::Search);
		}
		else Turn(EZwMood::Flee);
		return;
	}
	if (Mood == EZwMood::Flee || Mood == EZwMood::Warn) return;
	if (Mood == EZwMood::Routine)
	{
		Interest = At;
		if (FMath::FRand() < 0.5f) Me->Bark(TEXT("what"));
		Turn(EZwMood::Wonder);
	}
	else if (Mood == EZwMood::Wonder)
	{
		Interest = At;
		Since = 0;
		bThere = false;
		Goal = FVector::ZeroVector;
		Me->Do(NAME_None);
		StopMovement();
	}
}

void AZwMind::Send(FName Spot)
{
	if (!IsValid(Me)) return;
	for (int32 i = 0; i < Me->Spec.Route.Num(); ++i) if (Me->Spec.Route[i].Spot == Spot) { Stop = i; bThere = false; Goal = FVector::ZeroVector; return; }
	FZwStop Next;
	Next.Spot = Spot;
	Next.Seconds = 60;
	Stop = FMath::Min(Stop, Me->Spec.Route.Num());
	Me->Spec.Route.Insert(Next, Stop);
	bThere = false;
	Goal = FVector::ZeroVector;
}

void AZwMind::WentDown()
{
	StopMovement();
	Mood = EZwMood::Down;
	Notice = 0;
	AtSpot = NAME_None;
}

void AZwMind::CameBack()
{
	Mood = EZwMood::Routine;
	Turn(EZwMood::Search);
	Interest = Me->GetActorLocation();
}

void AZwMind::Live(float DeltaSeconds)
{
	AZwHero* Hero = Game->Hero;
	switch (Mood)
	{
	case EZwMood::Routine:
	{
		if (Notice > 0.35f) { StopMovement(); Goal = FVector::ZeroVector; Face(LastSeen, DeltaSeconds); return; }
		if (!bCharged && !Me->Spec.Guards.IsNone()) { bCharged = true; Charge = Game->Person(Me->Spec.Guards); }
		if (const AZwPerson* Guarded = Charge.Get(); Guarded && Guarded->IsUp())
		{
			// Beside and behind, never in the way.
			const float Side = GetTypeHash(Me->Spec.Id) % 2 ? 1 : -1;
			if (const double Now = GetWorld()->GetTimeSeconds(); Now > FlankIn)
			{
				FlankIn = Now + 0.4;
				// In the same room, however small it is: no further than the wall.
				const UNavigationSystemV1* Ground = UNavigationSystemV1::GetCurrent(GetWorld());
				const FVector Feet = Guarded->GetActorLocation() - FVector(0, 0, Guarded->GetCapsuleComponent()->GetScaledCapsuleHalfHeight());
				FNavLocation Floor;
				const FVector From = Ground && Ground->ProjectPointToNavigation(Feet, Floor, FVector(150, 150, 60)) ? Floor.Location : Feet;
				const FVector To = From - Guarded->GetActorForwardVector() * 130 + Guarded->GetActorRightVector() * Side * 110;
				if (!UNavigationSystemV1::NavigationRaycast(GetWorld(), From, To, Flank)) Flank = To;
			}
			const FVector Beside = Flank;
			const float Away = FVector::Dist2D(Me->GetActorLocation(), Beside);
			if (Away > 160) Go(Beside, Away > 500 ? 330 : FMath::Max(150.f, static_cast<float>(Guarded->GetVelocity().Size2D()) * 1.15f), 50, Guarded);
			else { StopMovement(); Goal = FVector::ZeroVector; Face(Me->GetActorLocation() + Guarded->GetActorForwardVector() * 300, DeltaSeconds); }
			return;
		}
		if (!Me->Spec.Route.Num()) return;
		const FZwStop& Next = Me->Spec.Route[Stop % Me->Spec.Route.Num()];
		if (StopName != Next.Spot) { StopName = Next.Spot; StopSpot = Game->Spot(Next.Spot); }
		const FZwSpot* Spot = StopSpot;
		if (!Spot) { Stop = (Stop + 1) % Me->Spec.Route.Num(); return; }
		if (!bThere)
		{
			AtSpot = NAME_None;
			if (Me->IsSettling()) return;
			const bool bSat = Me->bSeated && FVector::Dist2D(Me->GetActorLocation(), Spot->At) < 15;
			if (Spot->Seat && SeatOf != Spot->Id) { SeatOf = Spot->Id; SeatWay = Me->WayNear(Spot->At); }
			if (bSat || Go(Spot->Seat ? SeatWay : Spot->At, Me->Spec.Speed, 25))
			{
				if (FVector::Dist2D(Me->GetActorLocation(), Spot->At) > 420 || FMath::Abs(Me->GetActorLocation().Z - Spot->At.Z) > 220)
				{
					// No way leads there now. They are not there, so nothing that waits for them there may happen.
					bThere = true;
					Left = 4;
					SeatOf = NAME_None;
					return;
				}
				if (Spot->Seat && !bSat && FVector::Dist2D(Me->GetActorLocation(), Spot->At) < 420) { StopMovement(); Me->Settle(Spot->At, Spot->Yaw, true); return; }
				bThere = true;
				Left = Next.Seconds * FMath::FRandRange(0.9f, 1.15f);
				AtSpot = Spot->Id;
				Arrived = GetWorld()->GetTimeSeconds();
				Me->Do(Spot->Act);
				Me->Say(Next.Says, Next.Voice);
				Game->CameTo(Me, Spot->Id);
			}
			return;
		}
		const FRotator To(0, Spot->Yaw, 0);
		if (!AtSpot.IsNone()) Me->SetActorRotation(FMath::RInterpTo(Me->GetActorRotation(), To, DeltaSeconds, 4));
		if ((Left -= DeltaSeconds) <= 0 && (Me->Spec.Route.Num() > 1 || AtSpot.IsNone()))
		{
			bThere = false;
			Stop = (Stop + 1) % Me->Spec.Route.Num();
		}
		return;
	}
	case EZwMood::Wonder:
		if (Since < 0.8f) { Face(Interest, DeltaSeconds); return; }
		if (!bThere) { if (Go(Interest, 170, 90)) { bThere = true; Left = 5; Me->Do(TEXT("search")); } return; }
		if ((Left -= DeltaSeconds) <= 0) { Me->Bark(TEXT("nothing")); Turn(EZwMood::Routine); }
		return;
	case EZwMood::Search:
		if (!bThere)
		{
			if (Go(Interest, 380, 120))
			{
				bThere = true;
				Left = 6;
				Tends = nullptr;
				for (AZwPerson* Body : Game->Fallen())
				{
					if (!IsValid(Body) || Body->bHidden || Body == Game->Dragged() || FVector::Dist(Body->GetActorLocation(), Me->GetActorLocation()) > 300) continue;
					// One sees to them, the others look for who did it.
					if (Game->People.ContainsByPredicate([&](const AZwPerson* Who) { const AZwMind* Mind = Who->IsUp() && Who != Me ? Cast<AZwMind>(Who->GetController()) : nullptr; return Mind && Mind->Tends == Body; })) continue;
					Tends = Body;
					Left = Body->bOut ? 4 : 40;
					if (Body->bOut) break;
				}
				Me->Do(TEXT("search"));
			}
			return;
		}
		if (AZwPerson* Body = Tends.Get())
		{
			if (Body->IsUp() || Body->bHidden || Body == Game->Dragged() || FVector::Dist(Body->GetActorLocation(), Me->GetActorLocation()) > 400) { Tends = nullptr; Left = 0; }
			else
			{
				Face(Body->GetActorLocation(), DeltaSeconds);
				if (Body->bOut && Left - DeltaSeconds < 1) { Tends = nullptr; Game->Revive(Body); bThere = false; Goal = FVector::ZeroVector; return; }
			}
		}
		if ((Left -= DeltaSeconds) > 0) return;
		if (Since < 45)
		{
			FNavLocation Next;
			if (const UNavigationSystemV1* Ways = UNavigationSystemV1::GetCurrent(GetWorld()); Ways && (Ways->GetRandomReachablePointInRadius(Interest, 1500, Next) || Ways->GetRandomReachablePointInRadius(Me->GetActorLocation(), 1500, Next))) Interest = Next.Location;
			bThere = false;
			Goal = FVector::ZeroVector;
			Me->Do(NAME_None);
		}
		else Turn(EZwMood::Routine);
		return;
	case EZwMood::Warn:
	{
		if (WarnRate <= 0) { Me->Bark(TEXT("thanks")); Notice = 0; Turn(EZwMood::Routine); return; }
		if (Lost > 4) { Interest = LastSeen; Turn(Me->Spec.Role == TEXT("guard") ? EZwMood::Search : EZwMood::Wonder); return; }
		if (!IsMild(WarnWhy)) { Why = WarnWhy; if (Why != TEXT("hunted")) Game->Provoke(); Game->Seen(Me, Why); Alarm(LastSeen); return; }
		const FVector Target = Lost > 0.4f ? LastSeen : Hero->GetActorLocation();
		if (Go(Target, 230, 170, Lost > 0.4f ? nullptr : Hero)) Face(Target, DeltaSeconds);
		// Who is on the way out is walked with, not counted down. Nobody is walked with for ever.
		const float Before = Patience;
		if (WarnWhy != TEXT("private") || Since > 60 || !Leaves()) Patience -= DeltaSeconds;
		if (Before > 4 && Patience <= 4) Me->Bark(TEXT("last"));
		if (Patience <= 0) { Game->Seen(Me, WarnWhy); Alarm(LastSeen); if (Mood == EZwMood::Flee) Game->CallGuards(LastSeen); }
		return;
	}
	case EZwMood::Fight:
	{
		if (!Hero->IsUp() || Lost > 14) { Turn(EZwMood::Search); Interest = LastSeen; return; }
		if (Me->bSeated || Me->IsSettling()) { Go(Hero->GetActorLocation(), 420, 150, Hero); return; }
		Me->Draw(true);
		const float Far = FVector::Dist(Me->GetActorLocation(), Hero->GetActorLocation());
		// Whoever has only been where they should not be is run after and called to. Shots are for those who are dangerous, or who do not stop.
		const bool bShoots = Game->IsProvoked() || Since > 8;
		if (Lost > 0.4f || Far > (bShoots ? 1800 : 450) || (!bClear && Far > 250))
		{
			if (!bShoots && Since > 3 && Since - DeltaSeconds <= 3) Me->Bark(TEXT("last"));
			Go(Lost > 0.4f ? LastSeen : Hero->GetActorLocation(), 420, 150, Lost > 0.4f ? nullptr : Hero);
			return;
		}
		StopMovement();
		Goal = FVector::ZeroVector;
		Me->Aim(true);
		if (Me->Anim()) Me->Anim()->Pitch = (Hero->Chest() - Me->Chest()).Rotation().Pitch;
		Face(Hero->GetActorLocation(), DeltaSeconds);
		const double Now = GetWorld()->GetTimeSeconds();
		if (bShoots && bClear && Lost == 0 && Since > 1.2f && Game->MayShoot() && Now > ShotIn)
		{
			if (Me->Rounds <= 0) { Me->Do(TEXT("reload")); Me->Rounds = 12; Me->LastShot = Now + 1.6; ShotIn = Now + 2.2; return; }
			// The first shots go wide, moving helps, and so does distance.
			const float Error = FMath::GetMappedRangeValueClamped(FVector2f(200, 2000), FVector2f(14, 90), Far) * (Hero->GetVelocity().Size() > 250 ? 1.8f : 1.f) * (Since < 3 ? 1.7f : 1.f);
			ShotIn = Now + FMath::FRandRange(0.45f, 1.1f);
			Me->Shoot(Me->Eyes(), Hero->Chest() + FMath::VRand() * Error, false);
		}
		return;
	}
	case EZwMood::Flee:
		if (!bThere)
		{
			if (Goal.IsZero())
			{
				const FVector Danger = !Interest.IsZero() ? Interest : Me->GetActorLocation();
				Interest = Game->Refuge(Me);
				if (Since < 0.3f) Game->CallGuards(Danger);
			}
			if (Go(Interest, 480, 150)) { bThere = true; Me->Do(TEXT("cower")); }
			return;
		}
		if (Since > 60 && !Game->IsHunted()) Turn(EZwMood::Routine);
		return;
	default:
		return;
	}
}
