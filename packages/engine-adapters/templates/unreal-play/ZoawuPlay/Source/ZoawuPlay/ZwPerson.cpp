#include "ZwPerson.h"
#include "ZwAnim.h"
#include "ZwEar.h"
#include "ZwGame.h"
#include "ZwHero.h"
#include "Components/CapsuleComponent.h"
#include "Components/SkeletalMeshComponent.h"
#include "Engine/BlueprintGeneratedClass.h"
#include "Engine/SkeletalMesh.h"
#include "Engine/SkeletalMeshSocket.h"
#include "Engine/World.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "Kismet/GameplayStatics.h"
#include "MetaHumanCharacterActorInterface.h"
#include "MetaHumanCollection.h"
#include "MetaHumanCollectionBlueprintLibrary.h"
#include "MetaHumanInstance.h"
#include "StructUtils/PropertyBag.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "PhysicsEngine/PhysicsAsset.h"

AZwPerson::AZwPerson()
{
	PrimaryActorTick.bCanEverTick = true;
	GetCapsuleComponent()->InitCapsuleSize(34, 90);
	GetMesh()->SetRelativeLocationAndRotation(FVector(0, 0, -91), FRotator(0, -90, 0));
	GetMesh()->VisibilityBasedAnimTickOption = EVisibilityBasedAnimTickOption::AlwaysTickPose;
	Held = CreateDefaultSubobject<USkeletalMeshComponent>(TEXT("Held"));
	Held->SetupAttachment(GetMesh());
	Held->SetCollisionEnabled(ECollisionEnabled::NoCollision);
	Held->SetHiddenInGame(true);

	UCharacterMovementComponent* Legs = GetCharacterMovement();
	Legs->bOrientRotationToMovement = true;
	Legs->RotationRate = FRotator(0, 400, 0);
	Legs->MaxAcceleration = 900;
	// More than the ways ask for (AgentMaxStepHeight), or somebody stops at an edge that the way leads over.
	Legs->MaxStepHeight = 50;
	Legs->BrakingDecelerationWalking = 900;
	Legs->GetNavMovementProperties()->bUseAccelerationForPaths = true;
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
	Wear(Spec.Body, Spec.Dress, Look ? Look->Colour : FLinearColor::White);
	if (USkeletalMesh* Gun = Game->PistolMesh()) Held->SetSkeletalMeshAsset(Gun);
}

namespace
{
	/** Whoever has no body of their own gets this one. The clips were made for it. */
	const TCHAR* Mannequin = TEXT("/Game/Characters/Mannequins/Meshes/SKM_Manny_Simple.SKM_Manny_Simple");

	/** What a slot offers under this name. A head can go with several bodies, so what still fits comes first. */
	bool Find(UMetaHumanInstance* Whole, const FZwPiece& Piece, FMetaHumanPaletteItemKey& Found)
	{
		const TArray<FMetaHumanPaletteItemKey> Keys = UMetaHumanCharacterInstanceBlueprintLibrary::GetAllowedItemKeysForSlot(Whole, Piece.Slot);
		const FMetaHumanPaletteItemKey* Key = Keys.FindByPredicate([&](const FMetaHumanPaletteItemKey& Each) { return Each.ToAssetNameString().EndsWith(Piece.Item); });
		if (!Key) Key = Keys.FindByPredicate([&](const FMetaHumanPaletteItemKey& Each) { return Each.ToAssetNameString().Contains(Piece.Item); });
		if (Key) Found = *Key;
		return Key != nullptr;
	}

	void Dye(UMetaHumanInstance* Whole, const FMetaHumanPaletteItemPath& Path, const FZwPiece& Piece)
	{
		FInstancedPropertyBag Bag = Whole->GetCurrentInstanceParametersForItem(Path);
		const UPropertyBag* Shape = Bag.GetPropertyBagStruct();
		if (!Shape) return;
		TArray<FPropertyBagPropertyDesc> Each(Shape->GetPropertyDescs());
		for (const FPropertyBagPropertyDesc& One : Each)
		{
			if (const float* Number = Piece.Numbers.Find(One.Name)) Bag.SetValueFloat(One.Name, *Number);
			for (const auto& [Begins, Colour] : Piece.Dyes) if (One.Name.ToString().StartsWith(Begins)) Bag.SetValueStruct(One.Name, Colour);
		}
		Whole->OverrideInstanceParameters(Path, Bag);
	}

	UMetaHumanInstance* PutTogether(UObject* Owner, const FZwDress& Dress)
	{
		UMetaHumanCollection* Collection = LoadObject<UMetaHumanCollection>(nullptr, *Dress.Collection);
		if (!Collection) return nullptr;
		UMetaHumanInstance* Whole = NewObject<UMetaHumanInstance>(Owner);
		Whole->SetMetaHumanCollection(Collection);
		for (const FZwPiece& Piece : Dress.Pieces)
		{
			FMetaHumanPaletteItemKey Key;
			if (!Find(Whole, Piece, Key)) { UE_LOG(LogTemp, Warning, TEXT("Zoawu: no %s fits as %s"), *Piece.Item, *Piece.Slot.ToString()); continue; }
			Whole->SetSingleSlotSelection(Piece.Slot, Key);
		}
		Whole->Assemble();
		for (const FMetaHumanPaletteItemPath& Path : UMetaHumanCharacterInstanceBlueprintLibrary::GetInstanceParameterItemPaths(Whole))
		{
			for (const FZwPiece& Piece : Dress.Pieces) if ((Piece.Dyes.Num() || Piece.Numbers.Num()) && Path.ToDebugString().Contains(Piece.Item)) Dye(Whole, Path, Piece);
		}
		return Whole;
	}
}

AActor* AZwPerson::PutOn(UClass* Class)
{
	FActorSpawnParameters How;
	How.Owner = this;
	How.SpawnCollisionHandlingOverride = ESpawnActorCollisionHandlingMethod::AlwaysSpawn;
	AActor* On = GetWorld()->SpawnActor<AActor>(Class, GetMesh()->GetComponentTransform(), How);
	On->AttachToComponent(GetMesh(), FAttachmentTransformRules::SnapToTargetNotIncludingScale);
	GetMesh()->SetSkeletalMeshAsset(nullptr);
	return On;
}

void AZwPerson::Wear(const FString& Path, const FZwDress& Dress, FLinearColor Tint)
{
	if (Skin) { Skin->Destroy(); Skin = nullptr; }
	if (UMetaHumanInstance* Whole = Dress.Pieces.Num() ? PutTogether(this, Dress) : nullptr)
	{
		UClass* Class = LoadClass<AActor>(nullptr, *Dress.Actor);
		if (Class && Class->ImplementsInterface(UMetaHumanCharacterActorInterface::StaticClass()))
		{
			Skin = PutOn(Class);
			IMetaHumanCharacterActorInterface::Execute_SetMetaHumanInstance(Skin, Whole);
		}
	}
	const bool bBlueprint = Path.EndsWith(TEXT("_C"));
	if (UClass* Class = !Skin && bBlueprint ? LoadClass<AActor>(nullptr, *Path) : nullptr) Skin = PutOn(Class);
	if (USkeletalMesh* Asset = Skin ? nullptr : LoadObject<USkeletalMesh>(nullptr, Path.IsEmpty() || bBlueprint ? Mannequin : *Path))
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
	if (Skin)
	{
		TInlineComponentArray<UPrimitiveComponent*> Parts(Skin);
		for (UPrimitiveComponent* Part : Parts)
		{
			Part->SetCollisionEnabled(ECollisionEnabled::NoCollision);
			USkeletalMeshComponent* Face = Part->GetFName() == TEXT("Face") ? Cast<USkeletalMeshComponent>(Part) : nullptr;
			if (!Face) continue;
			Face->SetAnimInstanceClass(UZwFace::StaticClass());
			if (UZwFace* Moves = Cast<UZwFace>(Face->GetAnimInstance())) Moves->Of = this;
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
	// A body that came with nothing to hit has no weight or shape yet.
	Now->RecreatePhysicsState();
	Hold();
}

void AZwPerson::Hold()
{
	const FName Grip = TEXT("HandGrip_R");
	USkeletalMeshComponent* Now = Body();
	if (Now->DoesSocketExist(Grip)) { Held->AttachToComponent(Now, FAttachmentTransformRules::SnapToTargetNotIncludingScale, Grip); return; }
	Held->AttachToComponent(Now, FAttachmentTransformRules::SnapToTargetNotIncludingScale, TEXT("hand_r"));
	const USkeletalMesh* Manny = LoadObject<USkeletalMesh>(nullptr, Mannequin);
	if (const USkeletalMeshSocket* Place = Manny ? Manny->FindSocket(Grip) : nullptr) Held->SetRelativeLocationAndRotation(Place->RelativeLocation, Place->RelativeRotation);
}

void AZwPerson::Steps(float DeltaSeconds)
{
	const float Speed = GetVelocity().Size2D();
	if (Speed < 40 || !GetCharacterMovement()->IsMovingOnGround()) { Gone = 0; return; }
	// A step gets longer the faster somebody goes.
	if ((Gone += Speed * DeltaSeconds) < FMath::GetMappedRangeValueClamped(FVector2f(100, 480), FVector2f(68, 135), Speed)) return;
	Gone = 0;
	if (Game && !bIsCrouched) Game->Ear->Step(this, Speed > 300);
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
	if (IsUp()) { Climb(DeltaSeconds); Steps(DeltaSeconds); }
	if (LimpIn >= 0 && (LimpIn -= DeltaSeconds) < 0) Limp();
	// The capsule goes with the body that is dragged, so that it is found where it lies.
	if (bLimp) GetCapsuleComponent()->SetWorldLocation(Body()->GetSocketLocation(TEXT("pelvis")) + FVector(0, 0, 60));
}

void AZwPerson::Climb(float DeltaSeconds)
{
	UCharacterMovementComponent* Legs = GetCharacterMovement();
	if (Climbing >= 0)
	{
		Climbing = FMath::Min(1.f, Climbing + DeltaSeconds / 0.55f);
		FVector Now = FMath::Lerp(ClimbFrom, ClimbTo, FMath::SmoothStep(0.3f, 1.f, Climbing));
		Now.Z = FMath::Lerp(ClimbFrom.Z, ClimbTo.Z, FMath::SmoothStep(0.f, 0.6f, Climbing));
		SetActorLocation(Now);
		if (Climbing >= 1) { Climbing = -1; Legs->SetMovementMode(MOVE_Walking); }
		return;
	}
	const FVector Wish = Legs->GetCurrentAcceleration().GetSafeNormal2D();
	HeldUp = !Wish.IsNearlyZero() && Legs->IsMovingOnGround() && GetVelocity().Size2D() < 40 ? HeldUp + DeltaSeconds : 0;
	if (HeldUp < 0.25f) return;
	HeldUp = 0;
	float Radius, Half;
	GetCapsuleComponent()->GetScaledCapsuleSize(Radius, Half);
	const FVector Here = GetActorLocation();
	const float Feet = Here.Z - Half;
	const FCollisionQueryParams Without(FName(TEXT("ZwClimb")), false, this);
	// Room to stand, and more than a chair: so it is looked at twice.
	FHitResult Top, Beyond;
	const auto Look = [&](float Far, FHitResult& Hit)
	{
		const FVector Ahead = Here + Wish * Far;
		return GetWorld()->LineTraceSingleByChannel(Hit, FVector(Ahead.X, Ahead.Y, Feet + 70), FVector(Ahead.X, Ahead.Y, Feet + 12), ECC_Pawn, Without)
			&& !Hit.bStartPenetrating && Hit.ImpactNormal.Z > 0.75f && !Cast<APawn>(Hit.GetActor());
	};
	if (!Look(Radius + 28, Top) || !Look(Radius + 75, Beyond) || FMath::Abs(Top.ImpactPoint.Z - Beyond.ImpactPoint.Z) > 18) return;
	const FVector To = Top.ImpactPoint + FVector(0, 0, Half + 3);
	const FCollisionShape Room = FCollisionShape::MakeCapsule(Radius - 4, Half - 2);
	const FVector Over(Here.X, Here.Y, To.Z);
	if (GetWorld()->OverlapBlockingTestByChannel(To, FQuat::Identity, ECC_Pawn, Room, Without) || GetWorld()->OverlapBlockingTestByChannel(Over, FQuat::Identity, ECC_Pawn, Room, Without)) return;
	ClimbFrom = Here;
	ClimbTo = To;
	Climbing = 0;
	Legs->StopMovementImmediately();
	Legs->SetMovementMode(MOVE_Flying);
}

void AZwPerson::Hurt(float Amount, AZwPerson* By, const FVector& Push, FName Bone)
{
	if (bDead) return;
	// Nobody who lies there survives a bullet.
	if (bOut) { Fall(true, false, Push, Bone); return; }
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
	UE_LOG(LogTemp, Verbose, TEXT("ZoawuPlay %s goes down, dead=%d"), *Spec.Id.ToString(), bKilled);
	Climbing = -1;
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
	Now->SetCollisionResponseToChannel(ECC_GameTraceChannel1, ECR_Block);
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
	UE_LOG(LogTemp, Verbose, TEXT("ZoawuPlay shot of %s hits %s %s at %.0f"), *Spec.Id.ToString(), *GetNameSafe(Hit.GetActor()), *Hit.BoneName.ToString(), Hit.Distance);
	if (bBody || bWall)
	{
		if (AZwPerson* Who = Game->PersonOf(Hit.GetActor()))
		{
			const bool bHead = Hit.BoneName.ToString().Contains(TEXT("head")) || Hit.BoneName.ToString().Contains(TEXT("neck")) || Hit.ImpactPoint.Z > Who->Eyes().Z - 12;
			// The player is given the time to answer or to run; nobody else is.
			Who->Hurt(Who == Game->Hero ? 20 : bHead ? 200 : 45, this, Along * 280, Hit.BoneName);
		}
		else if (UPrimitiveComponent* Thing = Hit.GetComponent(); Thing && Thing->IsSimulatingPhysics()) Thing->AddImpulseAtLocation(Along * 900, Hit.ImpactPoint);
		Game->Sound(TEXT("impact"), Hit.ImpactPoint);
	}
	return true;
}

void AZwPerson::PassBy()
{
	TArray<AZwPerson*> All = Game->People;
	All.Add(Game->Hero);
	for (AZwPerson* Who : All)
	{
		if (Who == this || Passing.Contains(Who) || FVector::Dist2D(Who->GetActorLocation(), GetActorLocation()) > 130) continue;
		MoveIgnoreActorAdd(Who);
		Passing.Add(Who);
	}
}

void AZwPerson::PassedBy()
{
	for (int32 i = Passing.Num() - 1; i >= 0; --i)
	{
		AZwPerson* Who = Passing[i].Get();
		if (Who && FVector::Dist2D(Who->GetActorLocation(), GetActorLocation()) < 90) continue;
		if (Who) MoveIgnoreActorRemove(Who);
		Passing.RemoveAt(i);
	}
}

void AZwPerson::Bark(FName Of)
{
	if (const FZwBark* Found = Spec.Barks.FindByPredicate([Of](const FZwBark& Each) { return Each.Of == Of; })) Say(Found->Says, Found->Voice);
}

void AZwPerson::Say(const FString& Text, const FString& Voice)
{
	if (!Text.IsEmpty() && IsUp()) Game->Heard(this, Text, Voice);
}
