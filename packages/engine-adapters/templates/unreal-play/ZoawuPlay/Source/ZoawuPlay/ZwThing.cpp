#include "ZwThing.h"
#include "ZwGame.h"
#include "ZwHero.h"
#include "ZwPerson.h"
#include "Components/SkeletalMeshComponent.h"
#include "Components/StaticMeshComponent.h"
#include "Engine/StaticMesh.h"
#include "TimerManager.h"

AZwThing::AZwThing()
{
	PrimaryActorTick.bCanEverTick = true;
	RootComponent = CreateDefaultSubobject<USceneComponent>(TEXT("Foot"));
	Shape = CreateDefaultSubobject<UStaticMeshComponent>(TEXT("Shape"));
	Shape->SetupAttachment(RootComponent);
}

void AZwThing::EndPlay(const EEndPlayReason::Type Reason)
{
	if (IsValid(Game))
	{
		Game->Things.Remove(this);
		if (AZwHero* Hero = Game->Hero; IsValid(Hero))
		{
			if (Hero->Near == this) Hero->Near = nullptr;
			if (Hero->HiddenIn == this && (Reason == EEndPlayReason::Destroyed || Reason == EEndPlayReason::RemovedFromWorld)) Game->HideHero(nullptr);
		}
	}
	Super::EndPlay(Reason);
}

bool AZwThing::IsItem() const
{
	static const TSet<FName> Items = { TEXT("pistol"), TEXT("wire"), TEXT("coin"), TEXT("poison"), TEXT("key"), TEXT("tool"), TEXT("clue") };
	return Items.Contains(Spec.Kind);
}

void AZwThing::Become(AZwGame* InGame, const FZwThingSpec& InSpec)
{
	Game = InGame;
	Spec = InSpec;
	SetActorLocationAndRotation(Spec.At, FRotator(0, Spec.Yaw, 0));
	UStaticMesh* Mesh = Spec.Mesh.IsEmpty() ? nullptr : LoadObject<UStaticMesh>(nullptr, *Spec.Mesh);
	if (Mesh)
	{
		Shape->SetStaticMesh(Mesh);
		Shape->SetRelativeScale3D(FVector(Spec.Scale));
	}
	else if (Spec.Kind == TEXT("door"))
	{
		Mesh = LoadObject<UStaticMesh>(nullptr, TEXT("/Engine/BasicShapes/Cube.Cube"));
		Shape->SetStaticMesh(Mesh);
		Shape->SetRelativeScale3D(Spec.Size / 100);
		// The hinge is at the foot of the frame, the leaf hangs beside it.
		Shape->SetRelativeLocation(FVector(Spec.Size.X / 2, 0, Spec.Size.Z / 2));
	}
	Shape->SetVisibility(Mesh != nullptr);
	Shape->SetCollisionEnabled(IsItem() || !Mesh ? ECollisionEnabled::NoCollision : ECollisionEnabled::QueryAndPhysics);
	if (Spec.Kind == TEXT("door")) { Shape->SetCanEverAffectNavigation(false); LookIn = FMath::FRand() * 0.15f; }
	else SetActorTickEnabled(false);
}

FVector AZwThing::Middle() const
{
	return Shape->GetStaticMesh() ? Shape->Bounds.Origin : GetActorLocation() + FVector(0, 0, 90);
}

FString AZwThing::Offer(const AZwPerson* Who, FString& Lacks) const
{
	if (!Spec.Needs.IsNone() && !bUnlocked && !Who->Has.Contains(Spec.Needs))
	{
		Lacks = Game->NameOf(Spec.Needs);
	}
	if (IsItem()) return bUsed ? FString() : FString::Printf(TEXT("Take %s"), *Spec.Name);
	if (Spec.Kind == TEXT("door")) return bOpen ? FString() : FString::Printf(TEXT("Open %s"), *Spec.Name);
	if (Spec.Kind == TEXT("container"))
	{
		if (Game->Dragged()) return Inside < 2 ? FString::Printf(TEXT("Hide the body in %s"), *Spec.Name) : FString();
		return Inside == 0 ? FString::Printf(TEXT("Hide in %s"), *Spec.Name) : FString();
	}
	if (Spec.Kind == TEXT("outfit")) return Who->Outfit == Spec.Does ? FString() : FString::Printf(TEXT("Change into %s"), *Spec.Name);
	if (Spec.Kind == TEXT("exit")) return Game->MayLeave() ? FString::Printf(TEXT("Leave by %s"), *Spec.Name) : FString();
	return bUsed ? FString() : Spec.Name;
}

bool AZwThing::IsHandled() const { return Spec.Kind != TEXT("door") && Spec.Kind != TEXT("exit") && Spec.Kind != TEXT("container"); }

void AZwThing::GoWith(AZwPerson* Who, float After)
{
	FTimerHandle Touches, Gone;
	TWeakObjectPtr<AZwPerson> By = Who;
	GetWorldTimerManager().SetTimer(Touches, FTimerDelegate::CreateWeakLambda(this, [this, By]
	{
		if (By.IsValid() && bUsed) Shape->AttachToComponent(By->Body(), FAttachmentTransformRules::KeepWorldTransform, TEXT("hand_r"));
	}), FMath::Max(After, 0.01f), false);
	GetWorldTimerManager().SetTimer(Gone, FTimerDelegate::CreateWeakLambda(this, [this]
	{
		Shape->AttachToComponent(RootComponent, FAttachmentTransformRules::KeepWorldTransform);
		Shape->SetRelativeLocationAndRotation(FVector::ZeroVector, FRotator::ZeroRotator);
		if (bUsed) SetActorHiddenInGame(true);
	}), FMath::Max(After * 2, 0.02f), false);
}

float AZwThing::Use(AZwPerson* Who)
{
	FString Lacks;
	float After = 0;
	if (Offer(Who, Lacks).IsEmpty()) return 0;
	if (!Lacks.IsEmpty())
	{
		Game->Tell(FString::Printf(TEXT("You need %s"), *Lacks));
		Game->Sound(TEXT("locked"), GetActorLocation());
		return 0;
	}
	bUnlocked = true;
	if (Spec.Illegal) Game->Crime(Who, 2, AZwGame::Tampering);
	Game->Fact(TEXT("used"), Spec.Id);
	if (IsItem())
	{
		bUsed = true;
		for (int32 i = 0; i < FMath::Max(1, Spec.Count); ++i) Who->Has.Add(Spec.Kind == TEXT("coin") ? FName(TEXT("coin")) : Spec.Id);
		After = Who->Handle(TEXT("take"), Middle());
		GoWith(Who, After);
		Game->Fact(TEXT("has"), Spec.Id);
		Game->Sound(TEXT("take"), GetActorLocation());
		if (!Spec.Says.IsEmpty()) Game->Tell(Spec.Says);
	}
	else if (Spec.Kind == TEXT("door"))
	{
		bOpen = true;
		OpenFor = 4;
		Who->Handle(TEXT("open"), GetActorTransform().TransformPosition(FVector(Spec.Size.X * 0.88f, 0, 102)));
		// It opens away from whoever comes.
		Side = GetActorTransform().InverseTransformPosition(Who->GetActorLocation()).Y > 0 ? -1 : 1;
		Game->Sound(TEXT("door"), GetActorLocation());
	}
	else if (Spec.Kind == TEXT("container"))
	{
		if (AZwPerson* Body = Game->Dragged())
		{
			Game->Drag(nullptr);
			Body->Hide();
			++Inside;
			Game->Fact(TEXT("hid"), Body->Spec.Id);
		}
		else Game->HideHero(this);
		Game->Sound(TEXT("door"), GetActorLocation());
	}
	else if (Spec.Kind == TEXT("outfit")) Game->Dress(Spec.Does, nullptr);
	else if (Spec.Kind == TEXT("exit")) Game->Leave(Spec.Name);
	else
	{
		bUsed = true;
		After = Who->Handle(TEXT("use"), Middle());
		Game->Sound(TEXT("use"), GetActorLocation(), Spec.UseSound);
		if (Spec.Kind == TEXT("trap")) Game->Arm(this);
		if (!Spec.Says.IsEmpty()) Game->Tell(Spec.Says);
	}
	return After;
}

void AZwThing::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);
	if (Spec.Kind != TEXT("door") || !IsValid(Game)) return;
	if (!bOpen)
	{
		// Those who belong here have the key.
		if ((LookIn -= DeltaSeconds) <= 0)
		{
			LookIn = 0.15f;
			if (AZwPerson* Near = Game->NearestUp(GetActorLocation() + GetActorForwardVector() * Spec.Size.X / 2, 130))
			{
				bOpen = true;
				OpenFor = 2;
				Side = GetActorTransform().InverseTransformPosition(Near->GetActorLocation()).Y > 0 ? -1 : 1;
			}
		}
		if (!bOpen && Swing == 0) return;
	}
	else if ((OpenFor -= DeltaSeconds) < 0)
	{
		if (Game->AnybodyNear(GetActorLocation() + GetActorForwardVector() * Spec.Size.X / 2, 150)) OpenFor = 0.15f;
		else bOpen = false;
	}
	const float Before = Swing;
	Swing = FMath::FInterpTo(Swing, bOpen ? 95 * Side : 0, DeltaSeconds, 5);
	if (!bOpen && FMath::Abs(Swing) < 0.05f) Swing = 0;
	// Whoever walks into the open leaf pushes it along.
	const float ReachSq = FMath::Square(Spec.Size.X + 40.f);
	const auto Push = [&](const AZwPerson* Who)
	{
		if (FVector::DistSquared2D(Who->GetActorLocation(), GetActorLocation()) > ReachSq) return;
		constexpr float Wide = 32;
		const FVector At = GetActorTransform().InverseTransformPosition(Who->GetActorLocation());
		const float Far = At.Size2D();
		if (Far < Wide || Far > Spec.Size.X + Wide || At.Z < 0 || At.Z > Spec.Size.Z + 50) return;
		const float Round = FMath::RadiansToDegrees(FMath::Atan2(At.Y, At.X)), Off = FMath::FindDeltaAngleDegrees(Round, Swing), Clear = FMath::RadiansToDegrees(FMath::Asin(Wide / Far));
		if (FMath::Abs(Off) < Clear) Swing = FMath::Clamp(Round + (Off < 0 ? -Clear : Clear), -165.f, 165.f);
	};
	if (FMath::Abs(Swing) > 1)
	{
		for (const AZwPerson* Who : Game->People) if (Who->IsUp()) Push(Who);
		if (Game->Hero) Push(Game->Hero);
	}
	// A leaf that somebody opened never holds up who comes from the other side.
	const ECollisionResponse Passes = bOpen || FMath::Abs(Swing) > 1 ? ECR_Ignore : ECR_Block;
	if (Shape->GetCollisionResponseToChannel(ECC_Pawn) != Passes) Shape->SetCollisionResponseToChannel(ECC_Pawn, Passes);
	if (Swing != Before)
	{
		const FRotator Turn(0, Swing, 0);
		Shape->SetRelativeRotation(Turn);
		if (Spec.Mesh.IsEmpty()) Shape->SetRelativeLocation(Turn.RotateVector(FVector(Spec.Size.X / 2, 0, 0)) + FVector(0, 0, Spec.Size.Z / 2));
	}
}
