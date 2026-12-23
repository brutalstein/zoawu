#include "ZwThing.h"
#include "ZwGame.h"
#include "ZwPerson.h"
#include "Components/StaticMeshComponent.h"
#include "Engine/StaticMesh.h"

AZwThing::AZwThing()
{
	PrimaryActorTick.bCanEverTick = true;
	RootComponent = CreateDefaultSubobject<USceneComponent>(TEXT("Foot"));
	Shape = CreateDefaultSubobject<UStaticMeshComponent>(TEXT("Shape"));
	Shape->SetupAttachment(RootComponent);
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
	if (Spec.Kind == TEXT("door")) Shape->SetCanEverAffectNavigation(false);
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

void AZwThing::Use(AZwPerson* Who)
{
	FString Lacks;
	if (Offer(Who, Lacks).IsEmpty()) return;
	if (!Lacks.IsEmpty())
	{
		Game->Tell(FString::Printf(TEXT("You need %s"), *Lacks));
		Game->Sound(TEXT("locked"), GetActorLocation());
		return;
	}
	bUnlocked = true;
	if (Spec.Illegal) Game->Crime(Who, 2, AZwGame::Tampering);
	Game->Fact(TEXT("used"), Spec.Id);
	if (IsItem())
	{
		bUsed = true;
		for (int32 i = 0; i < FMath::Max(1, Spec.Count); ++i) Who->Has.Add(Spec.Kind == TEXT("coin") ? FName(TEXT("coin")) : Spec.Id);
		SetActorHiddenInGame(true);
		Who->Do(TEXT("take"));
		Game->Fact(TEXT("has"), Spec.Id);
		Game->Sound(TEXT("take"), GetActorLocation());
		if (!Spec.Says.IsEmpty()) Game->Tell(Spec.Says);
	}
	else if (Spec.Kind == TEXT("door"))
	{
		bOpen = true;
		OpenFor = 4;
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
		Who->Do(TEXT("use"));
		Game->Sound(TEXT("use"), GetActorLocation());
		if (Spec.Kind == TEXT("trap")) Game->Arm(this);
		if (!Spec.Says.IsEmpty()) Game->Tell(Spec.Says);
	}
}

void AZwThing::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);
	if (Spec.Kind != TEXT("door")) return;
	if (!bOpen)
	{
		// Those who belong here have the key.
		if (AZwPerson* Near = Game->NearestUp(GetActorLocation() + GetActorForwardVector() * Spec.Size.X / 2, 130))
		{
			bOpen = true;
			OpenFor = 2;
			Side = GetActorTransform().InverseTransformPosition(Near->GetActorLocation()).Y > 0 ? -1 : 1;
		}
	}
	else if ((OpenFor -= DeltaSeconds) < 0 && !Game->AnybodyNear(GetActorLocation() + GetActorForwardVector() * Spec.Size.X / 2, 150)) bOpen = false;
	Swing = FMath::FInterpTo(Swing, bOpen ? 95 * Side : 0, DeltaSeconds, 5);
	// A leaf that somebody opened never holds up who comes from the other side.
	Shape->SetCollisionResponseToChannel(ECC_Pawn, bOpen || FMath::Abs(Swing) > 1 ? ECR_Ignore : ECR_Block);
	const FRotator Turn(0, Swing, 0);
	Shape->SetRelativeRotation(Turn);
	if (Spec.Mesh.IsEmpty()) Shape->SetRelativeLocation(Turn.RotateVector(FVector(Spec.Size.X / 2, 0, 0)) + FVector(0, 0, Spec.Size.Z / 2));
}
