#include "ZwPerson.h"
#include "ZwAnim.h"
#include "ZwGame.h"
#include "Components/CapsuleComponent.h"
#include "Components/SkeletalMeshComponent.h"
#include "Components/StaticMeshComponent.h"
#include "Engine/BlueprintGeneratedClass.h"
#include "Engine/SkeletalMesh.h"
#include "Engine/StaticMesh.h"
#include "Engine/World.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "Kismet/GameplayStatics.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "PhysicsEngine/PhysicsAsset.h"
#include "Sound/SoundBase.h"

AZwPerson::AZwPerson()
{
	PrimaryActorTick.bCanEverTick = true;
	GetCapsuleComponent()->InitCapsuleSize(34, 90);
	GetMesh()->SetRelativeLocationAndRotation(FVector(0, 0, -91), FRotator(0, -90, 0));
	GetMesh()->VisibilityBasedAnimTickOption = EVisibilityBasedAnimTickOption::AlwaysTickPose;
	Held = CreateDefaultSubobject<UStaticMeshComponent>(TEXT("Held"));
	Held->SetupAttachment(GetMesh());
	Held->SetCollisionEnabled(ECollisionEnabled::NoCollision);
	Held->SetHiddenInGame(true);

	UCharacterMovementComponent* Legs = GetCharacterMovement();
	Legs->bOrientRotationToMovement = true;
	Legs->RotationRate = FRotator(0, 400, 0);
	Legs->MaxAcceleration = 900;
	Legs->BrakingDecelerationWalking = 900;
	Legs->bUseRVOAvoidance = true;
	Legs->AvoidanceConsiderationRadius = 160;
	Legs->GetNavAgentPropertiesRef().bCanCrouch = true;
	bUseControllerRotationYaw = false;
}

void AZwPerson::Become(AZwGame* InGame, const FZwPersonSpec& InSpec)
{
	Game = InGame;
	Spec = InSpec;
	Outfit = Spec.Outfit;
	Has = Spec.Carries;
	const FZwOutfit* Look = Game->OutfitOf(Outfit);
	Wear(Spec.Body, Look ? Look->Colour : FLinearColor::White);
	if (UStaticMesh* Gun = Game->PistolMesh()) Held->SetStaticMesh(Gun);
}

void AZwPerson::Wear(const FString& Path, FLinearColor Tint)
{
	if (Skin) { Skin->Destroy(); Skin = nullptr; }
	const bool bBlueprint = Path.EndsWith(TEXT("_C"));
	if (UClass* Class = bBlueprint ? LoadClass<AActor>(nullptr, *Path) : nullptr)
	{
		FActorSpawnParameters How;
		How.Owner = this;
		How.SpawnCollisionHandlingOverride = ESpawnActorCollisionHandlingMethod::AlwaysSpawn;
		Skin = GetWorld()->SpawnActor<AActor>(Class, GetMesh()->GetComponentTransform(), How);
		Skin->AttachToComponent(GetMesh(), FAttachmentTransformRules::SnapToTargetNotIncludingScale);
		TInlineComponentArray<UPrimitiveComponent*> Parts(Skin);
		for (UPrimitiveComponent* Part : Parts) Part->SetCollisionEnabled(ECollisionEnabled::NoCollision);
		GetMesh()->SetSkeletalMeshAsset(nullptr);
	}
	else if (USkeletalMesh* Asset = LoadObject<USkeletalMesh>(nullptr, Path.IsEmpty() || bBlueprint ? TEXT("/Game/Characters/Mannequins/Meshes/SKM_Manny_Simple.SKM_Manny_Simple") : *Path))
	{
		GetMesh()->SetSkeletalMeshAsset(Asset);
		if (Path.IsEmpty() || bBlueprint)
		{
			for (int32 i = 0; i < GetMesh()->GetNumMaterials(); ++i)
			{
				if (UMaterialInstanceDynamic* Dye = GetMesh()->CreateDynamicMaterialInstance(i)) Dye->SetVectorParameterValue(TEXT("Paint Tint"), Tint);
			}
		}
	}
	USkeletalMeshComponent* Now = Body();
	Now->SetAnimInstanceClass(UZwAnim::StaticClass());
	if (UZwAnim* Moves = Anim())
	{
		Moves->Clips = Game->Clips;
		Moves->Walker = this;
	}
	Now->SetCollisionResponseToAllChannels(ECR_Ignore);
	Now->SetCollisionResponseToChannel(ECC_GameTraceChannel1, ECR_Block);
	Now->SetCollisionResponseToChannel(ECC_WorldStatic, ECR_Block);
	Now->SetCollisionEnabled(ECollisionEnabled::QueryOnly);
	Held->AttachToComponent(Now, FAttachmentTransformRules::SnapToTargetNotIncludingScale, Now->DoesSocketExist(TEXT("HandGrip_R")) ? TEXT("HandGrip_R") : TEXT("hand_r"));
}

USkeletalMeshComponent* AZwPerson::Body() const
{
	if (Skin)
	{
		TInlineComponentArray<USkeletalMeshComponent*> Parts(Skin);
		for (USkeletalMeshComponent* Part : Parts) if (Part->GetFName() == TEXT("Body")) return Part;
		if (Parts.Num()) return Parts[0];
	}
	return GetMesh();
}

UZwAnim* AZwPerson::Anim() const { return Cast<UZwAnim>(Body()->GetAnimInstance()); }

FVector AZwPerson::Eyes() const
{
	const USkeletalMeshComponent* Now = Body();
	return Now->DoesSocketExist(TEXT("head")) ? Now->GetSocketLocation(TEXT("head")) + FVector(0, 0, 8) : GetActorLocation() + FVector(0, 0, 70);
}

FVector AZwPerson::Chest() const
{
	const USkeletalMeshComponent* Now = Body();
	return Now->DoesSocketExist(TEXT("spine_04")) ? Now->GetSocketLocation(TEXT("spine_04")) : GetActorLocation() + FVector(0, 0, 30);
}

float AZwPerson::Do(FName Act, float Rate)
{
	UZwAnim* Moves = Anim();
	return Moves ? Moves->Act(Act, Rate) : 0;
}

void AZwPerson::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);
	if (UZwAnim* Moves = Anim())
	{
		Moves->Way = bDrawn ? TEXT("pistol") : bIsCrouched ? TEXT("crouch") : TEXT("unarmed");
	}
	if (LimpIn >= 0 && (LimpIn -= DeltaSeconds) < 0) Limp();
	// The capsule goes with the body that is dragged, so that it is found where it lies.
	if (bLimp) GetCapsuleComponent()->SetWorldLocation(Body()->GetSocketLocation(TEXT("pelvis")) + FVector(0, 0, 60));
}

void AZwPerson::Hurt(float Amount, AZwPerson* By, const FVector& Push, FName Bone)
{
	if (!IsUp()) return;
	Health -= Amount;
	LastHurt = GetWorld()->GetTimeSeconds();
	if (Health <= 0) Fall(true, false, Push, Bone);
	else Do(TEXT("hit"));
	Game->WasHurt(this, By);
}

void AZwPerson::Fall(bool bKilled, bool bAccident, const FVector& Push, FName Bone)
{
	if (bDead || (bOut && !bKilled)) return;
	const bool bWasUp = !bOut;
	bDead = bKilled;
	bOut = !bKilled;
	bByAccident = bAccident;
	Draw(false);
	GetCharacterMovement()->DisableMovement();
	GetCapsuleComponent()->SetCollisionEnabled(ECollisionEnabled::NoCollision);
	Shove = Push;
	ShoveAt = Bone;
	if (bWasUp)
	{
		const float Seconds = Push.IsNearlyZero() ? Do(TEXT("collapse")) : 0;
		LimpIn = Seconds > 0 ? Seconds * 0.7f : 0.02f;
	}
	Game->WentDown(this);
}

void AZwPerson::Limp()
{
	USkeletalMeshComponent* Now = Body();
	if (!Now->GetPhysicsAsset()) return;
	bLimp = true;
	Now->SetCollisionProfileName(TEXT("Ragdoll"));
	Now->SetCollisionResponseToChannel(ECC_Pawn, ECR_Ignore);
	Now->SetCollisionResponseToChannel(ECC_Camera, ECR_Ignore);
	// Bodies that were only there to be hit have no weight. They are made again as bodies that fall.
	Now->RecreatePhysicsState();
	Now->SetAllBodiesSimulatePhysics(true);
	Now->SetSimulatePhysics(true);
	Now->WakeAllRigidBodies();
	Now->SetAllPhysicsLinearVelocity(GetVelocity());
	if (!Shove.IsNearlyZero()) Now->AddImpulse(Shove, ShoveAt.IsNone() ? TEXT("spine_03") : ShoveAt, true);
}

void AZwPerson::WakeUp()
{
	if (!bOut) return;
	bOut = bFound = false;
	USkeletalMeshComponent* Now = Body();
	const FVector At = bLimp ? Now->GetSocketLocation(TEXT("pelvis")) : GetActorLocation();
	bLimp = false;
	LimpIn = -1;
	Now->SetAllBodiesSimulatePhysics(false);
	Now->SetSimulatePhysics(false);
	Now->SetCollisionEnabled(ECollisionEnabled::QueryOnly);
	SetActorLocation(At + FVector(0, 0, 95), false, nullptr, ETeleportType::TeleportPhysics);
	Now->AttachToComponent(Skin ? Skin->GetRootComponent() : GetCapsuleComponent(), FAttachmentTransformRules::SnapToTargetNotIncludingScale);
	if (!Skin) Now->SetRelativeLocationAndRotation(FVector(0, 0, -91), FRotator(0, -90, 0));
	Do(NAME_None);
	GetCapsuleComponent()->SetCollisionEnabled(ECollisionEnabled::QueryAndPhysics);
	GetCharacterMovement()->SetMovementMode(MOVE_Walking);
}

void AZwPerson::Hide()
{
	bHidden = true;
	bLimp = false;
	Body()->SetAllBodiesSimulatePhysics(false);
	SetActorHiddenInGame(true);
	if (Skin) Skin->SetActorHiddenInGame(true);
}

void AZwPerson::Draw(bool bShow)
{
	if (bDrawn == bShow) return;
	bDrawn = bShow;
	Held->SetHiddenInGame(!bShow);
	GetCharacterMovement()->bOrientRotationToMovement = !bShow;
	bUseControllerRotationYaw = bShow;
}

bool AZwPerson::Shoot(const FVector& From, const FVector& Towards, bool bSilenced)
{
	const double Now = GetWorld()->GetTimeSeconds();
	if (Now - LastShot < 0.22) return false;
	LastShot = Now;
	if (Rounds <= 0) { Do(TEXT("dry")); return false; }
	--Rounds;
	Do(TEXT("fire"));
	Game->Noise(GetActorLocation(), bSilenced ? 700 : 6000, TEXT("shot"), this);
	Game->Sound(bSilenced ? TEXT("shot_quiet") : TEXT("shot"), Held->GetComponentLocation());

	FCollisionQueryParams Without(FName(TEXT("ZwShot")), true, this);
	if (Skin) Without.AddIgnoredActor(Skin);
	const FVector Along = (Towards - From).GetSafeNormal();
	FHitResult Hit, Wall;
	const FVector End = From + Along * 15000;
	// Bodies answer to the shot, walls to sight. What is nearer stops it.
	const bool bBody = GetWorld()->LineTraceSingleByChannel(Hit, From, End, ECC_GameTraceChannel1, Without);
	const bool bWall = GetWorld()->LineTraceSingleByChannel(Wall, From, End, ECC_Visibility, Without);
	if (bWall && (!bBody || Wall.Distance < Hit.Distance)) Hit = Wall;
	if (bBody || bWall)
	{
		if (AZwPerson* Who = Game->PersonOf(Hit.GetActor()))
		{
			const bool bHead = Hit.BoneName.ToString().Contains(TEXT("head")) || Hit.BoneName.ToString().Contains(TEXT("neck")) || Hit.ImpactPoint.Z > Who->Eyes().Z - 12;
			Who->Hurt(bHead ? 200 : 45, this, Along * 280, Hit.BoneName);
		}
		else if (UPrimitiveComponent* Thing = Hit.GetComponent(); Thing && Thing->IsSimulatingPhysics()) Thing->AddImpulseAtLocation(Along * 900, Hit.ImpactPoint);
		Game->Sound(TEXT("impact"), Hit.ImpactPoint);
	}
	return true;
}

void AZwPerson::Say(const FString& Text, const FString& Voice)
{
	if (!Text.IsEmpty() && IsUp()) Game->Heard(this, Text, Voice);
}
