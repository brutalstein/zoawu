#include "ZwMind.h"
#include "ZwAnim.h"
#include "ZwGame.h"
#include "ZwHero.h"
#include "ZwPerson.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "NavigationSystem.h"
#include "Navigation/PathFollowingComponent.h"

AZwMind::AZwMind()
{
	PrimaryActorTick.bCanEverTick = true;
	bWantsPlayerState = false;
}

void AZwMind::Begin(AZwGame* InGame)
{
	Game = InGame;
	Me = Cast<AZwPerson>(GetPawn());
	LookIn = FMath::FRand() * 0.15f;
}

bool AZwMind::Go(const FVector& Where, float Speed, float Near)
{
	Me->GetCharacterMovement()->MaxWalkSpeed = Speed;
	if (FVector::Dist2D(Me->GetActorLocation(), Where) < Near + 20)
	{
		StopMovement();
		return true;
	}
	const FVector Here = Me->GetActorLocation();
	const double Now = GetWorld()->GetTimeSeconds();
	if (!Goal.Equals(Where, 40)) { Mark = Here; MarkedAt = Now; }
	if (!Goal.Equals(Where, 40) || GetMoveStatus() == EPathFollowingStatus::Idle)
	{
		Goal = Where;
		if (Me->Anim() && Me->Anim()->IsActing()) Me->Do(NAME_None);
		if (MoveToLocation(Where, Near, true, true, true) == EPathFollowingRequestResult::Failed) return true;
	}
	if (FVector::Dist2D(Here, Mark) > 40)
	{
		Mark = Here;
		MarkedAt = Now;
		Me->PassedBy();
	}
	else if (Now - MarkedAt > 2)
	{
		// Somebody has the place: beside it will do. Somebody is in the way: past them.
		if (FVector::Dist2D(Here, Where) < Near + 150) { StopMovement(); return true; }
		Me->PassBy();
		MarkedAt = Now;
	}
	return false;
}

void AZwMind::Face(const FVector& Where, float DeltaSeconds)
{
	const FRotator To(0, (Where - Me->GetActorLocation()).Rotation().Yaw, 0);
	Me->SetActorRotation(FMath::RInterpTo(Me->GetActorRotation(), To, DeltaSeconds, 5));
	SetControlRotation(Me->GetActorRotation());
}

bool AZwMind::Sees(const FVector& Point, const AActor* Of, float Far) const
{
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
	Goal = FVector::ZeroVector;
	Me->Do(NAME_None);
	StopMovement();
}

void AZwMind::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);
	if (!Game || !Me || Mood == EZwMood::Down || Game->IsOver()) return;
	Since += DeltaSeconds;
	if ((LookIn -= DeltaSeconds) <= 0)
	{
		LookIn = 0.15f;
		Look(0.15f);
	}
	Live(DeltaSeconds);
}

void AZwMind::Look(float DeltaSeconds)
{
	AZwHero* Hero = Game->Hero;
	const bool bGuard = Me->Spec.Role == TEXT("guard");
	const bool bSees = Hero->IsUp() && !Hero->bHidden && (Sees(Hero->Eyes(), Hero, 3200) || Sees(Hero->Chest(), Hero, 3200));
	if (bSees) LastSeen = Hero->GetActorLocation();
	const FZwVerdict Verdict = bSees ? Game->Judge(Me) : FZwVerdict();
	if (Verdict.Rate > 0)
	{
		const float Far = FVector::Dist(Me->GetActorLocation(), Hero->GetActorLocation());
		const float Close = FMath::GetMappedRangeValueClamped(FVector2f(250, 3000), FVector2f(2.2f, 0.25f), Far);
		if (Notice == 0 && Mood == EZwMood::Routine) Game->Sound(TEXT("noticed"), Me->GetActorLocation());
		Notice = FMath::Min(1.f, Notice + DeltaSeconds * Verdict.Rate * Close);
		Why = Verdict.Why;
		if (Notice >= 1 && Mood != EZwMood::Fight && Mood != EZwMood::Flee && Mood != EZwMood::Warn) Sure();
	}
	else Notice = FMath::Max(0.f, Notice - DeltaSeconds * 0.35f);
	Lost = bSees ? 0 : Lost + DeltaSeconds;

	if (Mood == EZwMood::Fight || Mood == EZwMood::Flee) return;
	for (AZwPerson* Body : Game->Fallen())
	{
		if (Body->bHidden || Body->bFound || Body == Me) continue;
		if (!Sees(Body->GetActorLocation(), Body, 1800)) continue;
		Body->bFound = true;
		Game->BodyFound(Body, Me);
		Interest = Body->GetActorLocation();
		Turn(bGuard ? EZwMood::Search : EZwMood::Flee);
		return;
	}
}

void AZwMind::Sure()
{
	const bool bGuard = Me->Spec.Role == TEXT("guard");
	if (Why == TEXT("private"))
	{
		Patience = 9;
		Me->Say(bGuard ? TEXT("This area is closed. You need to leave.") : TEXT("Excuse me, you can't be in here."), TEXT("bark_leave"));
		Turn(EZwMood::Warn);
		return;
	}
	Game->Seen(Me, Why);
	Alarm(LastSeen);
}

void AZwMind::Alarm(const FVector& At)
{
	if (Mood == EZwMood::Down) return;
	LastSeen = Interest = At;
	const bool bFights = Me->Spec.Role == TEXT("guard") && Me->Spec.Armed;
	if (bFights && Mood != EZwMood::Fight)
	{
		Me->Say(TEXT("Contact! Over here!"), TEXT("bark_contact"));
		Turn(EZwMood::Fight);
		Lost = 0;
	}
	else if (!bFights && Mood != EZwMood::Flee)
	{
		if (FMath::FRand() < 0.4f) Me->Say(TEXT("Oh God. Somebody help!"), TEXT("bark_help"));
		Turn(EZwMood::Flee);
	}
}

void AZwMind::HearNoise(const FVector& At, FName What, AZwPerson* By)
{
	if (Mood == EZwMood::Down || Mood == EZwMood::Fight || Mood == EZwMood::Flee || By == Me) return;
	const bool bGuard = Me->Spec.Role == TEXT("guard");
	Interest = At;
	if (What == TEXT("shot"))
	{
		if (By && By->Spec.Role == TEXT("guard") && !Game->IsHunted()) return;
		if (bGuard) { Me->Say(TEXT("Shots fired!"), TEXT("bark_shots")); Turn(EZwMood::Search); }
		else Turn(EZwMood::Flee);
		return;
	}
	if (Mood == EZwMood::Routine)
	{
		if (FMath::FRand() < 0.5f) Me->Say(TEXT("What was that?"), TEXT("bark_what"));
		Turn(EZwMood::Wonder);
	}
}

void AZwMind::Send(FName Spot)
{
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
		if (const AZwPerson* Charge = Me->Spec.Guards.IsNone() ? nullptr : Game->Person(Me->Spec.Guards); Charge && Charge->IsUp())
		{
			// Beside and behind, never in the way.
			const float Side = GetTypeHash(Me->Spec.Id) % 2 ? 1 : -1;
			const FVector Beside = Charge->GetActorLocation() - Charge->GetActorForwardVector() * 130 + Charge->GetActorRightVector() * Side * 110;
			const float Away = FVector::Dist2D(Me->GetActorLocation(), Beside);
			if (Away > 160) Go(Beside, Away > 500 ? 330 : FMath::Max(150.f, static_cast<float>(Charge->GetVelocity().Size2D()) * 1.15f), 50);
			else { StopMovement(); Goal = FVector::ZeroVector; Face(Me->GetActorLocation() + Charge->GetActorForwardVector() * 300, DeltaSeconds); }
			return;
		}
		if (!Me->Spec.Route.Num()) return;
		const FZwStop& Next = Me->Spec.Route[Stop % Me->Spec.Route.Num()];
		const FZwSpot* Spot = Game->Spot(Next.Spot);
		if (!Spot) { Stop = (Stop + 1) % Me->Spec.Route.Num(); return; }
		if (!bThere)
		{
			AtSpot = NAME_None;
			if (Go(Spot->At, Me->Spec.Speed, 25))
			{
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
		Me->SetActorRotation(FMath::RInterpTo(Me->GetActorRotation(), To, DeltaSeconds, 4));
		if ((Left -= DeltaSeconds) <= 0 && Me->Spec.Route.Num() > 1)
		{
			bThere = false;
			Stop = (Stop + 1) % Me->Spec.Route.Num();
		}
		return;
	}
	case EZwMood::Wonder:
		if (Since < 0.8f) { Face(Interest, DeltaSeconds); return; }
		if (!bThere) { if (Go(Interest, 170, 90)) { bThere = true; Left = 5; Me->Do(TEXT("search")); } return; }
		if ((Left -= DeltaSeconds) <= 0) { Me->Say(TEXT("Must have been nothing."), TEXT("bark_nothing")); Turn(EZwMood::Routine); }
		return;
	case EZwMood::Search:
		if (!bThere)
		{
			if (Go(Interest, 380, 120))
			{
				bThere = true;
				Left = 6;
				Me->Do(TEXT("search"));
				for (AZwPerson* Body : Game->Fallen()) if (Body->bOut && !Body->bHidden && FVector::Dist(Body->GetActorLocation(), Me->GetActorLocation()) < 300) Game->Revive(Body);
			}
			return;
		}
		if ((Left -= DeltaSeconds) > 0) return;
		if (Since < 45)
		{
			FNavLocation Next;
			if (const UNavigationSystemV1* Ways = UNavigationSystemV1::GetCurrent(GetWorld()); Ways && Ways->GetRandomReachablePointInRadius(Interest, 1500, Next)) Interest = Next.Location;
			bThere = false;
			Goal = FVector::ZeroVector;
			Me->Do(NAME_None);
		}
		else Turn(EZwMood::Routine);
		return;
	case EZwMood::Warn:
	{
		const FZwVerdict Verdict = Game->Judge(Me);
		if (Verdict.Rate <= 0) { Me->Say(TEXT("Thank you. Have a good day."), TEXT("bark_thanks")); Notice = 0; Turn(EZwMood::Routine); return; }
		if (Lost > 4) { Turn(EZwMood::Search); return; }
		if (Verdict.Why != TEXT("private")) { Why = Verdict.Why; Game->Seen(Me, Why); Alarm(LastSeen); return; }
		if (Go(Hero->GetActorLocation(), 230, 170)) Face(Hero->GetActorLocation(), DeltaSeconds);
		const float Before = Patience;
		Patience -= DeltaSeconds;
		if (Before > 4 && Patience <= 4) Me->Say(TEXT("Last warning. Out. Now."), TEXT("bark_last"));
		if (Patience <= 0) { Game->Seen(Me, TEXT("private")); Alarm(LastSeen); if (Mood == EZwMood::Flee) Game->CallGuards(LastSeen); }
		return;
	}
	case EZwMood::Fight:
	{
		if (!Hero->IsUp() || Lost > 14) { Turn(EZwMood::Search); Interest = LastSeen; return; }
		Me->Draw(true);
		const float Far = FVector::Dist(Me->GetActorLocation(), Hero->GetActorLocation());
		if (Lost > 0.4f || Far > 1800) { Go(LastSeen, 420, 150); return; }
		StopMovement();
		Goal = FVector::ZeroVector;
		Face(Hero->GetActorLocation(), DeltaSeconds);
		const double Now = GetWorld()->GetTimeSeconds();
		if (Since > 0.9f && Now - Me->LastShot > FMath::FRandRange(0.45f, 1.1f))
		{
			if (Me->Rounds <= 0) { Me->Do(TEXT("reload")); Me->Rounds = 12; Me->LastShot = Now + 1.6; return; }
			// The first shots go wide, moving helps, and so does distance.
			const float Error = FMath::GetMappedRangeValueClamped(FVector2f(200, 2000), FVector2f(8, 70), Far) * (Hero->GetVelocity().Size() > 250 ? 1.8f : 1.f) * (Since < 3 ? 1.7f : 1.f);
			Me->Shoot(Me->Eyes(), Hero->Chest() + FMath::VRand() * Error, false);
		}
		return;
	}
	case EZwMood::Flee:
		if (!bThere)
		{
			if (Goal.IsZero())
			{
				Interest = Game->Refuge(Me);
				if (Since < 0.3f) Game->CallGuards(LastSeen.IsZero() ? Me->GetActorLocation() : LastSeen);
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
