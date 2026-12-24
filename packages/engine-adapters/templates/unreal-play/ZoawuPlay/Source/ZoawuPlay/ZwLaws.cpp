#include "ZwLaws.h"
#include "ZwGame.h"
#include "ZwHero.h"
#include "ZwPerson.h"
#include "Components/CapsuleComponent.h"
#include "Components/SkeletalMeshComponent.h"
#include "Engine/OverlapResult.h"
#include "Engine/World.h"
#include "GameFramework/CharacterMovementComponent.h"

namespace
{
	const TCHAR* Names[] = { TEXT("floats"), TEXT("lost"), TEXT("inside"), TEXT("shares"), TEXT("leaps"), TEXT("falls"), TEXT("torn") };
	constexpr float Every = 0.25f;
	/** A step, a stair or a squeeze past somebody is no breach yet. */
	constexpr float Grace = 1.5f;
}

void FZwLaws::Put(const AZwPerson* Who)
{
	Known.FindOrAdd(Who).At = FVector::ZeroVector;
}

void FZwLaws::Break(ELaw Law, const AZwPerson* Who, float Seconds, const FString& How)
{
	FKnown& Of = Known.FindOrAdd(Who);
	if ((Of.For[Law] += Seconds) < (Law == Leaps ? 0 : Grace)) return;
	Broken[Law] += Seconds;
	if (Of.bTold[Law]) return;
	Of.bTold[Law] = true;
	UE_LOG(LogTemp, Display, TEXT("ZoawuPlay law %s: %s at %s %s"), Names[Law], *Who->Spec.Id.ToString(), *Who->GetActorLocation().ToCompactString(), *How);
}

void FZwLaws::Watch(AZwGame* Game, float DeltaSeconds)
{
	TArray<AZwPerson*> All;
	for (AZwPerson* Who : Game->People) if (Who && Who->IsUp() && !Who->bHidden) All.Add(Who);
	if (Game->Hero && Game->Hero->IsUp() && !Game->Hero->bHidden) All.Add(Game->Hero);
	if ((LookIn += DeltaSeconds) >= Every)
	{
		const float Took = LookIn;
		LookIn = 0;
		// A body that has fallen is drawn where it weighs: not standing beside itself.
		for (const AZwPerson* Who : Game->People)
		{
			if (!Who || Who->IsUp() || Who->bHidden) continue;
			const FBodyInstance* Hips = Who->Body()->GetBodyInstance(TEXT("pelvis"));
			const bool bWeighs = Hips && Hips->IsInstanceSimulatingPhysics();
			if (const double Far = bWeighs ? FVector::Dist(Hips->GetUnrealWorldTransform().GetLocation(), Who->Body()->GetSocketLocation(TEXT("pelvis"))) : 0; Far > 35) Break(Torn, Who, Took, FString::Printf(TEXT("%.0f cm, spared=%d"), Far, Who->Body()->bEnableUpdateRateOptimizations));
			else Known.FindOrAdd(Who).For[Torn] = 0;
		}
		// A way across a whole land is long to work out: one person at each look.
		if (All.Num())
		{
			Turn = (Turn + 1) % All.Num();
			const AZwPerson* One = All[Turn];
			FKnown& Of = Known.FindOrAdd(One);
			if (!One->bSeated && !One->IsSettling() && One->GetCharacterMovement()->MovementMode != MOVE_Flying)
			{
				// Beside a table no way leads, but one begins an arm's length from it. From a roof there is none.
				bool bFound = false;
				One->WayNear(One->GetActorLocation() - FVector(0, 0, One->GetCapsuleComponent()->GetScaledCapsuleHalfHeight()), &bFound);
				Of.bLost = !bFound;
			}
			else Of.bLost = false;
		}
	}
	if (!All.Num()) return;
	// Spread the per-person sweeps across frames so every person is still checked about four times a second.
	const double Time = Game->GetWorld()->GetTimeSeconds();
	const int32 Batch = FMath::Clamp(FMath::CeilToInt(All.Num() * DeltaSeconds / Every), 1, All.Num());
	for (int32 Step = 0; Step < Batch; ++Step)
	{
		const AZwPerson* Who = All[Cursor % All.Num()];
		Cursor = (Cursor + 1) % All.Num();
		FKnown& Of = Known.FindOrAdd(Who);
		const FVector Here = Who->GetActorLocation();
		const float Took = Of.Last < 0 ? 0.f : static_cast<float>(Time - Of.Last);
		Of.Last = Time;
		if (Took <= 0 || Took > FMath::Max(1.f, DeltaSeconds * 2.f)) { Of.At = Here; continue; }
		const UCharacterMovementComponent* Legs = Who->GetCharacterMovement();
		float Radius, Half;
		Who->GetCapsuleComponent()->GetScaledCapsuleSize(Radius, Half);
		FCollisionQueryParams Without(FName(TEXT("ZwLaws")), false, Who);
		if (Who->Skin) Without.AddIgnoredActor(Who->Skin);
		bool Now[Count] = {};
		FString In;

		// Nobody gets anywhere faster than legs carry them, unless they are put there, which only happens out of sight.
		if (const double Far = FVector::Dist2D(Here, Of.At); !Of.At.IsZero() && Far > 250 + 700 * Took && Who->Body()->GetOwner()->WasRecentlyRendered(Took))
		{
			Break(Leaps, Who, 1, FString::Printf(TEXT("%.0f cm"), Far));
		}
		Of.At = Here;
		// Whoever sits is held by the seat, and whoever climbs is on the way.
		if (!Who->bSeated && !Who->IsSettling() && Legs->MovementMode != MOVE_Flying)
		{
			FHitResult Floor;
			const bool bFloor = Who->GetWorld()->SweepSingleByChannel(Floor, Here, Here - FVector(0, 0, Half + 25), FQuat::Identity, ECC_Pawn, FCollisionShape::MakeSphere(Radius * 0.7f), Without);
			Now[Floats] = !bFloor && !Legs->IsFalling();
			Now[Falls] = Legs->IsFalling();
			TArray<FOverlapResult> Around;
			Who->GetWorld()->OverlapMultiByChannel(Around, Here, FQuat::Identity, ECC_Pawn, FCollisionShape::MakeCapsule(Radius * 0.6f, Half * 0.7f), Without);
			const FOverlapResult* Wall = Around.FindByPredicate([](const FOverlapResult& Each) { return Each.bBlockingHit && !Cast<APawn>(Each.GetActor()); });
			Now[Inside] = Wall != nullptr;
			if (Wall) In = GetNameSafe(Wall->GetComponent()) + TEXT(" of ") + GetNameSafe(Wall->GetActor());
			Now[Lost] = Of.bLost;
			for (const AZwPerson* Other : All) Now[Shares] |= Other != Who && !Other->bSeated && FVector::Dist(Other->GetActorLocation(), Here) < 28;
		}
		else Of.bLost = false;
		for (int32 Law = 0; Law < Count; ++Law)
		{
			if (Law == Leaps) continue;
			if (Now[Law]) Break(static_cast<ELaw>(Law), Who, Took, Law == Inside ? In : FString());
			else Known[Who].For[Law] = 0;
		}
	}
}

FString FZwLaws::Say() const
{
	FString Text = TEXT("laws:");
	for (int32 Law = 0; Law < Count; ++Law) Text += FString::Printf(TEXT(" %s=%.1f"), Names[Law], Broken[Law]);
	return Text;
}

void FZwLaws::Defy(AZwGame* Game)
{
	const auto Put = [](AZwPerson* Who, const FVector& At) { Who->GetCharacterMovement()->StopMovementImmediately(); Who->SetActorLocation(At, false, nullptr, ETeleportType::TeleportPhysics); };
	int32 Roofs = 0, Walls = 0;
	AZwPerson* Last = nullptr;
	for (AZwPerson* Who : Game->People)
	{
		if (!Who || !Who->IsUp() || Who->bSeated) continue;
		const FVector Here = Who->GetActorLocation();
		FCollisionQueryParams Without(FName(TEXT("ZwDefy")), false, Who);
		if (Who->Skin) Without.AddIgnoredActor(Who->Skin);
		FHitResult Hit;
		if (Roofs < 1 && Who->GetWorld()->LineTraceSingleByChannel(Hit, Here + FVector(0, 0, 1500), Here, ECC_Pawn, Without) && Hit.ImpactPoint.Z > Here.Z + 150)
		{
			Put(Who, Hit.ImpactPoint + FVector(0, 0, 95));
			++Roofs;
		}
		else if (Walls < 1 && Who->GetWorld()->LineTraceSingleByChannel(Hit, Here, Here + FVector(1500, 0, 0), ECC_Pawn, Without) && !Cast<APawn>(Hit.GetActor()))
		{
			Who->GetCharacterMovement()->DisableMovement();
			Put(Who, Hit.ImpactPoint);
			++Walls;
		}
		else if (Last && Roofs && Walls)
		{
			for (AZwPerson* Each : { Who, Last }) Each->GetCharacterMovement()->DisableMovement();
			Who->GetCapsuleComponent()->SetCollisionResponseToChannel(ECC_Pawn, ECR_Ignore);
			Put(Who, Last->GetActorLocation() + FVector(5, 0, 0));
			return;
		}
		else Last = Who;
	}
}
