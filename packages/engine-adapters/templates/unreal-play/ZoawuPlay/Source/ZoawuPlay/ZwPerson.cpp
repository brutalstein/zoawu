#include "ZwPerson.h"
#include "ZwAnim.h"
#include "ZwEar.h"
#include "ZwGame.h"
#include "ZwHero.h"
#include "ZwMind.h"
#include "Components/CapsuleComponent.h"
#include "Components/SkeletalMeshComponent.h"
#include "Components/StaticMeshComponent.h"
#include "Engine/BlueprintGeneratedClass.h"
#include "Engine/SkeletalMesh.h"
#include "Engine/SkeletalMeshSocket.h"
#include "Engine/World.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "NavigationData.h"
#include "NavigationSystem.h"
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
	Prop = CreateDefaultSubobject<UStaticMeshComponent>(TEXT("Prop"));
	Prop->SetupAttachment(GetMesh());
	Prop->SetCollisionEnabled(ECollisionEnabled::NoCollision);
	Prop->SetHiddenInGame(true);

	UCharacterMovementComponent* Legs = GetCharacterMovement();
	Legs->bOrientRotationToMovement = true;
	Legs->RotationRate = FRotator(0, 400, 0);
	Legs->MaxAcceleration = 900;
	// More than the ways ask for (AgentMaxStepHeight), or somebody stops at an edge that the way leads over.
	Legs->MaxStepHeight = 50;
	Legs->BrakingDecelerationWalking = 900;
	Legs->GetNavMovementProperties()->bUseAccelerationForPaths = true;
	Legs->GetNavAgentPropertiesRef().bCanCrouch = true;
	bUseControllerRotationYaw = false;
}

void AZwPerson::EndPlay(const EEndPlayReason::Type Reason)
{
	if (IsValid(Game))
	{
		if (IsValid(Game->Ear)) Game->Ear->Silence(this);
		Game->Forget(this);
	}
	if ((Reason == EEndPlayReason::Destroyed || Reason == EEndPlayReason::RemovedFromWorld) && IsValid(Skin)) Skin->Destroy();
	Skin = nullptr;
	Frame.Reset();
	HeadPart.Reset();
	Passing.Reset();
	Super::EndPlay(Reason);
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
		// Dyed first: to dye what is already put together takes it apart again, and the engine then reads what it has freed.
		for (const FMetaHumanPaletteItemPath& Path : UMetaHumanCharacterInstanceBlueprintLibrary::GetInstanceParameterItemPaths(Whole))
		{
			for (const FZwPiece& Piece : Dress.Pieces) if ((Piece.Dyes.Num() || Piece.Numbers.Num()) && Path.ToDebugString().Contains(Piece.Item)) Dye(Whole, Path, Piece);
		}
		Whole->Assemble();
		return Whole;
	}
}

AActor* AZwPerson::PutOn(UClass* Class)
{
	FActorSpawnParameters How;
	How.Owner = this;
	How.SpawnCollisionHandlingOverride = ESpawnActorCollisionHandlingMethod::AlwaysSpawn;
	AActor* On = GetWorld()->SpawnActor<AActor>(Class, GetMesh()->GetComponentTransform(), How);
	if (!On) return nullptr;
	On->AttachToComponent(GetMesh(), FAttachmentTransformRules::SnapToTargetNotIncludingScale);
	GetMesh()->SetSkeletalMeshAsset(nullptr);
	return On;
}

void AZwPerson::Wear(const FString& Path, const FZwDress& Dress, FLinearColor Tint)
{
	Frame = nullptr;
	HeadPart = nullptr;
	if (IsValid(Skin)) Skin->Destroy();
	Skin = nullptr;
	if (UMetaHumanInstance* Whole = Dress.Pieces.Num() ? PutTogether(this, Dress) : nullptr)
	{
		UClass* Class = LoadClass<AActor>(nullptr, *Dress.Actor);
		if (Class && Class->ImplementsInterface(UMetaHumanCharacterActorInterface::StaticClass()))
		{
			Skin = PutOn(Class);
			if (Skin) IMetaHumanCharacterActorInterface::Execute_SetMetaHumanInstance(Skin, Whole);
			if (!IsValid(Skin)) Skin = nullptr;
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
	Frame = nullptr;
	USkeletalMeshComponent* Now = Body();
	// Set up the body before the face so the face copies an initialized anim instance, and always ticks after it.
	Now->SetAnimInstanceClass(UZwAnim::StaticClass());
	if (UZwAnim* Moves = Anim())
	{
		Moves->Clips = Game->Clips;
		Moves->Walker = this;
		// Everybody has a gait of their own, and keeps it in other clothes.
		Moves->Nature = (GetTypeHash(Spec.Id) % 1000) / 1000.f;
	}
	if (Skin)
	{
		TInlineComponentArray<UPrimitiveComponent*> Parts(Skin);
		for (UPrimitiveComponent* Part : Parts)
		{
			Part->SetCollisionEnabled(ECollisionEnabled::NoCollision);
			USkeletalMeshComponent* Face = Part->GetFName() == TEXT("Face") ? Cast<USkeletalMeshComponent>(Part) : nullptr;
			if (!Face) continue;
			HeadPart = Face;
			Face->bUseAttachParentBound = true;
			Face->AddTickPrerequisiteComponent(Now);
			Face->SetAnimInstanceClass(UZwFace::StaticClass());
			if (UZwFace* Moves = Cast<UZwFace>(Face->GetAnimInstance())) Moves->Of = this;
		}
	}
	Spare(true);
	Now->SetCollisionResponseToAllChannels(ECR_Ignore);
	Now->SetCollisionResponseToChannel(ECC_GameTraceChannel1, ECR_Block);
	Now->SetCollisionResponseToChannel(ECC_WorldStatic, ECR_Block);
	Now->SetCollisionEnabled(ECollisionEnabled::QueryOnly);
	// A body that came with nothing to hit has no weight or shape yet.
	Now->RecreatePhysicsState();
	Hold();
	RefreshPose();
}

void AZwPerson::RefreshPose()
{
	USkeletalMeshComponent* Now = Body();
	if (!IsValid(Now)) return;
	Now->UpdateComponentToWorld();
	if (!bLimp)
	{
		Now->TickAnimation(0.f, false);
		Now->RefreshBoneTransforms();
		Now->MarkRenderTransformDirty();
	}
	if (IsValid(Skin))
	{
		TInlineComponentArray<USkeletalMeshComponent*> Parts(Skin);
		for (USkeletalMeshComponent* Part : Parts)
		{
			if (Part == Now) continue;
			Part->UpdateComponentToWorld();
			if (Part == HeadPart.Get()) Part->TickAnimation(0.f, false);
			Part->RefreshBoneTransforms();
			Part->MarkRenderTransformDirty();
		}
	}
}

void AZwPerson::Hold()
{
	const FName Grip = TEXT("HandGrip_R");
	USkeletalMeshComponent* Now = Body();
	Prop->AttachToComponent(Now, FAttachmentTransformRules::SnapToTargetNotIncludingScale, TEXT("hand_r"));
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
	if (Frame.IsValid()) return Frame.Get();
	Frame = GetMesh();
	if (IsValid(Skin))
	{
		TInlineComponentArray<USkeletalMeshComponent*> Parts(Skin);
		if (Parts.Num()) Frame = Parts[0];
		for (USkeletalMeshComponent* Part : Parts) if (Part->GetFName() == TEXT("Body")) Frame = Part;
	}
	return Frame.Get();
}

void AZwPerson::Spare(bool bMay)
{
	// The player is always close, and a fallen body needs every frame on both body and head.
	TInlineComponentArray<USkeletalMeshComponent*> Parts(IsValid(Skin) ? Skin.Get() : this);
	bMay &= !IsA<AZwHero>();
	for (USkeletalMeshComponent* Part : Parts)
		Part->bEnableUpdateRateOptimizations = bMay && Part != HeadPart.Get();
	Body()->VisibilityBasedAnimTickOption = bMay ? EVisibilityBasedAnimTickOption::AlwaysTickPose : EVisibilityBasedAnimTickOption::AlwaysTickPoseAndRefreshBones;
	if (USkeletalMeshComponent* Face = HeadPart.Get())
		Face->VisibilityBasedAnimTickOption = bMay ? EVisibilityBasedAnimTickOption::OnlyTickPoseWhenRendered : EVisibilityBasedAnimTickOption::AlwaysTickPoseAndRefreshBones;
}

UZwAnim* AZwPerson::Anim() const { return Cast<UZwAnim>(Body()->GetAnimInstance()); }

FVector AZwPerson::Eyes() const
{
	static const FName HeadBone(TEXT("head"));
	const USkeletalMeshComponent* Now = Body();
	return Now->DoesSocketExist(HeadBone) ? Now->GetSocketLocation(HeadBone) + FVector(0, 0, 8) : GetActorLocation() + FVector(0, 0, 70);
}

FVector AZwPerson::Chest() const
{
	static const FName SpineBone(TEXT("spine_04"));
	const USkeletalMeshComponent* Now = Body();
	return Now->DoesSocketExist(SpineBone) ? Now->GetSocketLocation(SpineBone) : GetActorLocation() + FVector(0, 0, 30);
}

float AZwPerson::Do(FName Act, float Rate)
{
	UZwAnim* Moves = Anim();
	return Moves ? Moves->Act(Act, Rate) : 0;
}

void AZwPerson::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);
	static const FName CrouchWay(TEXT("crouch")), PistolWay(TEXT("pistol")), UnarmedWay(TEXT("unarmed")), PelvisBone(TEXT("pelvis"));
	if (UZwAnim* Moves = Anim())
	{
		Moves->Way = bIsCrouched ? CrouchWay : bAims ? PistolWay : UnarmedWay;
		Moves->bArmed = bDrawn && ShowIn < 0;
		Moves->bAims = bAims;
		Moves->bStands = IsUp() && Climbing < 0 && (bSeated || Settling >= 0 || GetCharacterMovement()->IsMovingOnGround());
		Moves->bSits = bSeated;
		const FZwClip* Holds = Moves->Holding();
		if (Holds && Prop->GetStaticMesh() != Holds->Held)
		{
			Prop->SetStaticMesh(Holds->Held);
			Prop->SetRelativeTransform(Holds->Hold);
		}
		Prop->SetHiddenInGame(!Holds || bHidden);
	}
	if (ShowIn >= 0 && (ShowIn -= DeltaSeconds) < 0) Held->SetHiddenInGame(!bDrawn);
	Attend(DeltaSeconds);
	if (IsUp())
	{
		Climb(DeltaSeconds);
		Steps(DeltaSeconds);
		// Caught on a kerb or rail without falling down: put back on the nearest way, never during a real fall.
		if (Game && !bHidden && !bSeated && !IsSettling() && Climbing < 0 && GetCharacterMovement()->IsFalling())
		{
			const float NowZ = GetActorLocation().Z;
			if (Perched < 0 || NowZ < FallZ - 15.f) { FallZ = NowZ; Perched = 0; }
			else if ((Perched += DeltaSeconds) > 1.f)
			{
				Perched = 0;
				float Radius, Half;
				GetCapsuleComponent()->GetScaledCapsuleSize(Radius, Half);
				bool bOk = false;
				const FVector Free = WayNear(GetActorLocation() - FVector(0, 0, Half), &bOk);
				if (bOk)
				{
					GetCharacterMovement()->StopMovementImmediately();
					GetCharacterMovement()->SetMovementMode(MOVE_Walking);
					SetActorLocation(Free + FVector(0, 0, Half + 2), false, nullptr, ETeleportType::TeleportPhysics);
					RefreshPose();
				}
			}
		}
		else Perched = -1;
	}
	else Perched = -1;
	// Who walks turns in a bend, who runs has to turn at once.
	GetCharacterMovement()->RotationRate.Yaw = FMath::GetMappedRangeValueClamped(FVector2f(100, 450), FVector2f(TurnsSlow, TurnsFast), static_cast<float>(GetVelocity().Size2D()));
	if (LimpIn >= 0 && (LimpIn -= DeltaSeconds) < 0) Limp();
	// The capsule goes with the body that is dragged, so that it is found where it lies.
	if (!bLimp) return;
	const FVector Hips = Body()->GetSocketLocation(PelvisBone);
	if (Hips.Z < Stood - 500)
	{
		// Nothing holds it, such as in deep water. The world would take it away with all that they carried.
		if (Game && Game->Dragged() == this) Game->Drag(nullptr);
		Body()->PutAllRigidBodiesToSleep();
		Body()->SetAllBodiesSimulatePhysics(false);
		bLimp = false;
		return;
	}
	GetCapsuleComponent()->SetWorldLocation(Hips + FVector(0, 0, 60));
	Lie(DeltaSeconds);
}

float AZwPerson::Lengths() const
{
	float Sum = 0;
	for (const TCHAR* Side : { TEXT("l"), TEXT("r") })
	{
		const auto At = [&](const TCHAR* Of) { return Body()->GetSocketLocation(FName(*FString::Printf(TEXT("%s_%s"), Of, Side))); };
		Sum += FVector::Dist(At(TEXT("thigh")), At(TEXT("calf"))) + FVector::Dist(At(TEXT("calf")), At(TEXT("foot"))) + FVector::Dist(At(TEXT("upperarm")), At(TEXT("lowerarm"))) + FVector::Dist(At(TEXT("lowerarm")), At(TEXT("hand")));
	}
	return Sum;
}

void AZwPerson::Lie(float DeltaSeconds)
{
	if (LiesFor < 0) return;
	if (Game->Dragged() == this) { LiesFor = 0; return; }
	if ((LiesFor += DeltaSeconds) < 6) return;
	LiesFor = -1;
	const FVector Hips = Body()->GetSocketLocation(TEXT("pelvis"));
	FHitResult Floor;
	FCollisionQueryParams Without(FName(TEXT("ZwLie")), false, this);
	if (Skin) Without.AddIgnoredActor(Skin);
	const bool bFloor = GetWorld()->LineTraceSingleByObjectType(Floor, Hips + FVector(0, 0, 15), Hips - FVector(0, 0, 600), FCollisionObjectQueryParams(FCollisionObjectQueryParams::AllStaticObjects), Without);
	UE_LOG(LogTemp, Display, TEXT("ZoawuPlay %s lies: above=%.0f stretch=%.2f speed=%.0f"), *Spec.Id.ToString(), bFloor ? Hips.Z - Floor.ImpactPoint.Z : 999.f, Lengths() / FMath::Max(Bones, 1.f), Body()->GetPhysicsLinearVelocity(TEXT("pelvis")).Size());
}

void AZwPerson::Climb(float DeltaSeconds)
{
	UCharacterMovementComponent* Legs = GetCharacterMovement();
	if (Settling >= 0)
	{
		Settling = FMath::Min(1.f, Settling + DeltaSeconds / SettleSeconds);
		SetActorLocation(FMath::Lerp(ClimbFrom, ClimbTo, Settling));
		// The legs go with it. Whoever sits down turns their back to the seat at the end.
		Legs->Velocity = Settling < 1 ? (ClimbTo - ClimbFrom) * FVector(1, 1, 0) / SettleSeconds : FVector::ZeroVector;
		SetActorRotation(FMath::RInterpTo(GetActorRotation(), FRotator(0, SettleYaw, 0), DeltaSeconds, bToSeat ? 5 : 3));
		if (Settling < 1) return;
		Settling = -1;
		bSeated = bToSeat;
		if (!bSeated) Legs->SetMovementMode(MOVE_Walking);
		return;
	}
	if (bSeated) return;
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
	// Nobody but the player climbs on what no way leads to, such as a desk: they would not know how to get down.
	if (this != Game->Hero && !HasWay(Top.ImpactPoint)) return;
	ClimbFrom = Here;
	ClimbTo = To;
	Climbing = 0;
	Legs->StopMovementImmediately();
	Legs->SetMovementMode(MOVE_Flying);
}

void AZwPerson::Hurt(float Amount, AZwPerson* By, const FVector& Push, FName Bone)
{
	// Who lies there still has weight.
	if (bLimp && !Push.IsNearlyZero()) Body()->AddImpulse(Push, Bone.IsNone() ? FName(TEXT("spine_03")) : Bone, true);
	if (bDead) return;
	// Nobody who lies there survives a bullet.
	if (bOut) { Fall(true, false, Push, Bone); return; }
	Health -= Amount;
	LastHurt = GetWorld()->GetTimeSeconds();
	if (Health <= 0) Fall(true, false, Push, Bone);
	else Do(TEXT("hit"));
	// Whoever hurts those who come after them is shot at.
	if (By == Game->Hero && Game->IsHunted()) Game->Provoke();
	Game->WasHurt(this, By);
}

void AZwPerson::Fall(bool bKilled, bool bAccident, const FVector& Push, FName Bone)
{
	if (bDead || (bOut && !bKilled)) return;
	const bool bWasUp = !bOut;
	UE_LOG(LogTemp, Verbose, TEXT("ZoawuPlay %s goes down, dead=%d"), *Spec.Id.ToString(), bKilled);
	Spare(false);
	Climbing = Settling = -1;
	bSeated = false;
	bDead = bKilled;
	bOut = !bKilled;
	bByAccident = bAccident;
	Speaks = -1;
	Mouth.Steps.Reset();
	if (Game && Game->Ear) Game->Ear->Silence(this);
	for (const TWeakObjectPtr<AZwPerson>& Each : Passing) if (AZwPerson* Who = Each.Get()) MoveIgnoreActorRemove(Who);
	Passing.Reset();
	Draw(false);
	GetCharacterMovement()->DisableMovement();
	GetCapsuleComponent()->SetCollisionEnabled(ECollisionEnabled::NoCollision);
	Shove = Push;
	ShoveAt = Bone;
	if (bWasUp)
	{
		const float Seconds = Push.IsNearlyZero() ? Do(TEXT("collapse")) : 0;
		LimpIn = Seconds > 0 ? Seconds * 0.7f : 0.02f;
		// Who sinks down where they are has no way left in them when they lie there.
		if (Seconds > 0) GetCharacterMovement()->StopMovementImmediately();
	}
	Game->WentDown(this);
}

void AZwPerson::Limp()
{
	USkeletalMeshComponent* Now = Body();
	if (!Now->GetPhysicsAsset()) return;
	RefreshPose();
	bLimp = true;
	Stood = GetActorLocation().Z;
	LiesFor = 0;
	Bones = Lengths();
	Now->SetCollisionProfileName(TEXT("Ragdoll"));
	Now->SetCollisionResponseToChannel(ECC_Pawn, ECR_Ignore);
	Now->SetCollisionResponseToChannel(ECC_Camera, ECR_Ignore);
	Now->SetCollisionResponseToChannel(ECC_GameTraceChannel1, ECR_Block);
	// Bodies that were only there to be hit have no weight. They are made again as bodies that fall.
	Now->RecreatePhysicsState();
	// From the hips on. A body at the root has nothing to hold on to: it would fall for ever, and take the place of the whole along.
	Now->SetAllBodiesBelowSimulatePhysics(TEXT("pelvis"), true, true);
	Now->SetAllBodiesBelowPhysicsBlendWeight(TEXT("pelvis"), 1, false, true);
	// Ragdoll bones are written after physics, so the face must copy them in PostPhysics.
	if (USkeletalMeshComponent* Face = HeadPart.Get()) Face->SetTickGroup(TG_PostPhysics);
	// A floor is thinner than what a push covers in a frame.
	Now->SetAllUseCCD(true);
	Now->WakeAllRigidBodies();
	Now->SetAllPhysicsLinearVelocity(GetVelocity());
	if (!Shove.IsNearlyZero()) Now->AddImpulse(Shove, ShoveAt.IsNone() ? TEXT("spine_03") : ShoveAt, true);
}

void AZwPerson::WakeUp()
{
	if (!bOut) return;
	bOut = bFound = false;
	SetActorTickEnabled(true);
	if (AController* Mind = GetController()) Mind->SetActorTickEnabled(true);
	USkeletalMeshComponent* Now = Body();
	Now->SetComponentTickEnabled(true);
	if (USkeletalMeshComponent* Face = HeadPart.Get())
	{
		Face->SetComponentTickEnabled(true);
		Face->SetTickGroup(TG_PrePhysics);
	}
	const FVector At = bLimp ? Now->GetSocketLocation(TEXT("pelvis")) : GetActorLocation();
	bLimp = false;
	LimpIn = -1;
	Now->SetAllBodiesSimulatePhysics(false);
	Now->SetSimulatePhysics(false);
	Now->SetCollisionEnabled(ECollisionEnabled::QueryOnly);
	// They may lie against a wall or half below a table, and nobody gets up inside of that.
	SetActorLocation(WayNear(At - FVector(0, 0, 12)) + FVector(0, 0, GetCapsuleComponent()->GetScaledCapsuleHalfHeight() + 2), false, nullptr, ETeleportType::TeleportPhysics);
	const bool bHasSkin = IsValid(Skin);
	if (!bHasSkin || Now != Skin->GetRootComponent())
		Now->AttachToComponent(bHasSkin ? Skin->GetRootComponent() : GetCapsuleComponent(), FAttachmentTransformRules::SnapToTargetNotIncludingScale);
	if (!bHasSkin) Now->SetRelativeLocationAndRotation(FVector(0, 0, -91), FRotator(0, -90, 0));
	Spare(true);
	Do(NAME_None);
	GetCapsuleComponent()->SetCollisionEnabled(ECollisionEnabled::QueryAndPhysics);
	GetCharacterMovement()->SetMovementMode(MOVE_Walking);
	RefreshPose();
}

void AZwPerson::Hide()
{
	bHidden = true;
	bLimp = false;
	LimpIn = -1;
	USkeletalMeshComponent* Now = Body();
	Now->SetAllBodiesSimulatePhysics(false);
	Now->SetCollisionEnabled(ECollisionEnabled::NoCollision);
	Now->SetComponentTickEnabled(false);
	if (USkeletalMeshComponent* Face = HeadPart.Get()) Face->SetComponentTickEnabled(false);
	SetActorHiddenInGame(true);
	if (IsValid(Skin)) Skin->SetActorHiddenInGame(true);
	SetActorTickEnabled(false);
	if (AController* Mind = GetController()) Mind->SetActorTickEnabled(false);
}

void AZwPerson::Draw(bool bShow)
{
	if (bDrawn == bShow) return;
	bDrawn = bShow;
	if (!bShow) Aim(false);
	// It is in the hand from the moment that the hand has been to the belt.
	const float Seconds = IsUp() ? Do(bShow ? TEXT("draw") : TEXT("holster")) : 0;
	ShowIn = Seconds * (bShow ? 0.3f : 0.6f);
	if (Seconds <= 0) { ShowIn = -1; Held->SetHiddenInGame(!bShow); }
}

void AZwPerson::Aim(bool bNow)
{
	bAims = bNow && bDrawn;
	GetCharacterMovement()->bOrientRotationToMovement = !bAims;
	bUseControllerRotationYaw = bAims;
}

float AZwPerson::Handle(FName Act, const FVector& At)
{
	const float Seconds = FMath::Clamp(Do(Act, 1.25f), 0.9f, 2.f);
	if (UZwAnim* Moves = Anim()) Moves->ReachFor(1, At, Seconds);
	return Seconds * 0.45f;
}

AZwPerson* AZwPerson::Company(float Within, bool bSpeaks) const
{
	const double Now = GetWorld()->GetTimeSeconds();
	AZwPerson* Best = nullptr;
	const auto Try = [&](AZwPerson* Who)
	{
		if (!Who || Who == this || !Who->IsUp() || Who->bHidden || (bSpeaks && Who->Speaks < Now)) return;
		const FVector To = Who->GetActorLocation() - GetActorLocation();
		if (To.Size() > Within || FVector::DotProduct(To.GetSafeNormal2D(), GetActorForwardVector()) < -0.2f) return;
		Within = To.Size();
		Best = Who;
	};
	for (AZwPerson* Who : Game->People) Try(Who);
	Try(Game->Hero);
	return Best;
}

void AZwPerson::Choose()
{
	const AZwMind* Mind = Cast<AZwMind>(GetController());
	if (Mind && (Mind->Notice > 0.1f || Mind->Mood == EZwMood::Warn || Mind->Mood == EZwMood::Fight) && IsValid(Game->Hero) && !Game->Hero->bHidden)
	{
		Watched = Game->Hero;
		Interest = 1;
		GlanceIn = 0.4f;
		return;
	}
	const bool bWalks = GetVelocity().Size2D() > 40;
	Watched = Company(700, true);
	if (Watched.IsValid()) { Interest = 1; GlanceIn = FMath::FRandRange(1.2f, 3.f); return; }
	if (FMath::FRand() < (bWalks ? 0.25f : 0.5f)) Watched = Company(bWalks ? 350 : 450, false);
	if (Watched.IsValid()) { Interest = 0.85f; GlanceIn = FMath::FRandRange(0.8f, 2.6f); return; }
	// Nobody there: ahead, or at whatever there is around.
	Interest = FMath::FRand() < 0.4f ? 0.f : 0.7f;
	Glance = Eyes() + FRotator(FMath::FRandRange(-14.f, 6.f), GetActorRotation().Yaw + FMath::FRandRange(-1.f, 1.f) * (bWalks ? 30 : 55), 0).Vector() * 700;
	GlanceIn = FMath::FRandRange(1.4f, 4.5f);
}

void AZwPerson::Attend(float DeltaSeconds)
{
	UZwAnim* Moves = Anim();
	if (!Moves || !Game) return;
	if (!IsUp() || !Moves->IsSeen()) { Moves->Look = 0; return; }
	if ((GlanceIn -= DeltaSeconds) <= 0) Choose();
	if (const AZwPerson* Who = Watched.Get()) Glance = Who->Eyes();
	Moves->LookAt = Glance;
	Moves->Look = Interest;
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
	// The eye finds the mark, the bullet leaves the barrel: what stands between those two stops it.
	const FVector Barrel = Held->Bounds.Origin, Mark = bBody || bWall ? Hit.ImpactPoint : End;
	const bool bBefore = GetWorld()->LineTraceSingleByChannel(Wall, Chest(), Barrel, ECC_Visibility, Without) || GetWorld()->LineTraceSingleByChannel(Wall, Barrel, Mark - (Mark - Barrel).GetSafeNormal() * 5, ECC_Visibility, Without);
	if (bBefore) Hit = Wall;
	UE_LOG(LogTemp, Verbose, TEXT("ZoawuPlay shot of %s hits %s %s at %.0f"), *Spec.Id.ToString(), *GetNameSafe(Hit.GetActor()), *Hit.BoneName.ToString(), Hit.Distance);
	if (bBody || bWall || bBefore)
	{
		if (AZwPerson* Who = Game->PersonOf(Hit.GetActor()))
		{
			// A hand that is held up is not a head.
			const FString Bone = Hit.BoneName.ToString();
			const bool bHead = Hit.BoneName.IsNone() ? Hit.ImpactPoint.Z > Who->Eyes().Z - 12 : Bone.Contains(TEXT("head")) || Bone.Contains(TEXT("neck"));
			// The player is given the time to answer or to run; nobody else is.
			Who->Hurt(Who == Game->Hero ? 15 : bHead ? 200 : 45, this, Along * 280, Hit.BoneName);
		}
		else if (UPrimitiveComponent* Thing = Hit.GetComponent(); Thing && Thing->IsSimulatingPhysics()) Thing->AddImpulseAtLocation(Along * 900, Hit.ImpactPoint);
		Game->Sound(TEXT("impact"), Hit.ImpactPoint);
	}
	return true;
}

void AZwPerson::PassBy()
{
	const auto Pass = [&](AZwPerson* Who)
	{
		if (!IsValid(Who) || Who == this || Passing.Contains(Who) || FVector::Dist2D(Who->GetActorLocation(), GetActorLocation()) > 130) return;
		MoveIgnoreActorAdd(Who);
		Passing.Add(Who);
	};
	for (AZwPerson* Who : Game->People) Pass(Who);
	Pass(Game->Hero);
}

void AZwPerson::Settle(const FVector& Floor, float Yaw, bool bSeat)
{
	ClimbFrom = GetActorLocation();
	ClimbTo = Floor + FVector(0, 0, GetCapsuleComponent()->GetScaledCapsuleHalfHeight() + 2);
	SettleYaw = Yaw;
	SettleSeconds = FMath::Clamp(FVector::Dist2D(ClimbFrom, ClimbTo) / 85, 0.35, 3.0);
	Settling = 0;
	bToSeat = bSeat;
	bSeated = false;
	Do(NAME_None);
	GetCharacterMovement()->DisableMovement();
}

bool AZwPerson::HasWay(const FVector& Floor) const
{
	const UNavigationSystemV1* Ways = UNavigationSystemV1::GetCurrent(GetWorld());
	const ANavigationData* Ground = Ways ? Ways->GetDefaultNavDataInstance() : nullptr;
	FVector Start;
	return Ground && Game && Game->WayStart(Start) && Ways->TestPathSync(FPathFindingQuery(this, *Ground, Floor, Start));
}

FVector AZwPerson::WayNear(const FVector& Floor, bool* bOk) const
{
	if (bOk) *bOk = false;
	const UNavigationSystemV1* Ways = UNavigationSystemV1::GetCurrent(GetWorld());
	const ANavigationData* Ground = Ways ? Ways->GetDefaultNavDataInstance() : nullptr;
	FVector Start;
	FNavLocation There;
	if (!Ground || !Game || !Game->WayStart(Start)) return Floor;
	TArray<NavNodeRef, TInlineAllocator<16>> Tried;
	for (const float Far : { 0.f, 45.f, 95.f, 160.f, 230.f, 300.f })
	{
		for (int32 i = 0; i < (Far > 0 ? 8 : 1); ++i)
		{
			const FVector At = Floor + FRotator(0, 45 * i, 0).RotateVector(FVector(Far, 0, 0));
			if (!Ways->ProjectPointToNavigation(At, There, FVector(18, 18, 45))) continue;
			// Every point on the same poly either reaches the start or does not.
			if (There.NodeRef != INVALID_NAVNODEREF && Tried.Contains(There.NodeRef)) continue;
			if (Ways->TestPathSync(FPathFindingQuery(this, *Ground, There.Location, Start))) { if (bOk) *bOk = true; return There.Location; }
			if (There.NodeRef != INVALID_NAVNODEREF) Tried.Add(There.NodeRef);
		}
	}
	return Floor;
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
	if (Text.IsEmpty() || !IsUp()) return;
	Speaks = GetWorld()->GetTimeSeconds() + 1 + Text.Len() * 0.055;
	Game->Heard(this, Text, Voice);
}
