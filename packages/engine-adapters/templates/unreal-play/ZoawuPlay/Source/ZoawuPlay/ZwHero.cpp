#include "ZwHero.h"
#include "ZwAnim.h"
#include "ZwGame.h"
#include "ZwMind.h"
#include "ZwThing.h"
#include "Camera/CameraComponent.h"
#include "Components/SkeletalMeshComponent.h"
#include "Components/CapsuleComponent.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "GameFramework/PlayerController.h"
#include "GameFramework/SpringArmComponent.h"
#include "Kismet/GameplayStatics.h"
#include "Navigation/CrowdManager.h"
#include "NavigationSystem.h"

AZwHero::AZwHero()
{
	Arm = CreateDefaultSubobject<USpringArmComponent>(TEXT("Arm"));
	Arm->SetupAttachment(RootComponent);
	Arm->SetRelativeLocation(FVector(0, 0, 62));
	Arm->TargetArmLength = 290;
	Arm->SocketOffset = FVector(0, 48, 8);
	Arm->ProbeSize = 14;
	Arm->bUsePawnControlRotation = true;
	Arm->bEnableCameraLag = true;
	Arm->CameraLagSpeed = 14;
	Eye = CreateDefaultSubobject<UCameraComponent>(TEXT("Eye"));
	Eye->SetupAttachment(Arm, USpringArmComponent::SocketName);
	Eye->FieldOfView = 78;
	GetCharacterMovement()->MaxAcceleration = 1500;
	TurnsSlow = 420;
	TurnsFast = 640;
	GetCharacterMovement()->SetCrouchedHalfHeight(62);
	GetCharacterMovement()->MaxWalkSpeedCrouched = 170;
}

void AZwHero::PossessedBy(AController* NewController)
{
	Super::PossessedBy(NewController);
	if (UCrowdManager* Crowd = UCrowdManager::GetCurrent(GetWorld())) Crowd->RegisterAgent(this);
	if (APlayerController* Player = Cast<APlayerController>(NewController))
	{
		Player->SetInputMode(FInputModeGameOnly());
		Player->PlayerCameraManager->ViewPitchMin = -65;
		Player->PlayerCameraManager->ViewPitchMax = 60;
	}
}

void AZwHero::GetCrowdAgentCollisions(float& Radius, float& Half) const { GetCapsuleComponent()->GetScaledCapsuleSize(Radius, Half); }
float AZwHero::GetCrowdAgentMaxSpeed() const { return GetCharacterMovement()->GetMaxSpeed(); }

void AZwHero::Choose()
{
	GlanceIn = 0.15f;
	Watched = nullptr;
	Interest = 0.9f;
	if (bAims) { Glance = Eyes() + GetControlRotation().Vector() * 2000; Interest = 1; return; }
	if (AZwThing* Thing = Wanted ? Wanted.Get() : Near.Get()) { Glance = Thing->Middle(); return; }
	if (Beside) { Watched = Beside; return; }
	Watched = Company(600, true);
	if (Watched.IsValid()) return;
	// Where the player looks, the hero looks.
	Glance = Eyes() + GetControlRotation().Vector() * 1000;
	Interest = 0.75f;
}

FZwWill AZwHero::Keys() const
{
	FZwWill Will;
	const APlayerController* Player = Cast<APlayerController>(GetController());
	if (!Player) return Will;
	const auto Down = [&](const FKey& A, const FKey& B) { return Player->IsInputKeyDown(A) || Player->IsInputKeyDown(B); };
	const auto Hit = [&](const FKey& A, const FKey& B) { return Player->WasInputKeyJustPressed(A) || Player->WasInputKeyJustPressed(B); };
	Will.Move.X = Player->IsInputKeyDown(EKeys::W) - Player->IsInputKeyDown(EKeys::S) + Player->GetInputAnalogKeyState(EKeys::Gamepad_LeftY);
	Will.Move.Y = Player->IsInputKeyDown(EKeys::D) - Player->IsInputKeyDown(EKeys::A) + Player->GetInputAnalogKeyState(EKeys::Gamepad_LeftX);
	float X = 0, Y = 0;
	Player->GetInputMouseDelta(X, Y);
	Will.Look = FVector2D(X, Y) * 1.6 + FVector2D(Player->GetInputAnalogKeyState(EKeys::Gamepad_RightX), Player->GetInputAnalogKeyState(EKeys::Gamepad_RightY)) * 130 * GetWorld()->GetDeltaSeconds();
	Will.bRun = Down(EKeys::LeftShift, EKeys::Gamepad_LeftThumbstick);
	Will.bAim = Down(EKeys::RightMouseButton, EKeys::Gamepad_LeftTrigger);
	Will.bFire = Hit(EKeys::LeftMouseButton, EKeys::Gamepad_RightTrigger);
	Will.bInstinct = Down(EKeys::LeftAlt, EKeys::Gamepad_RightShoulder);
	Will.bUse = Hit(EKeys::E, EKeys::Gamepad_FaceButton_Bottom);
	Will.bTake = Hit(EKeys::T, EKeys::Gamepad_FaceButton_Top);
	Will.bDrag = Hit(EKeys::G, EKeys::Gamepad_FaceButton_Right);
	Will.bSneak = Hit(EKeys::C, EKeys::Gamepad_RightThumbstick) || Player->WasInputKeyJustPressed(EKeys::LeftControl);
	Will.bWeapon = Hit(EKeys::One, EKeys::Gamepad_DPad_Right) || Player->WasInputKeyJustPressed(EKeys::Q);
	Will.bCoin = Hit(EKeys::Two, EKeys::Gamepad_DPad_Left);
	Will.bReload = Hit(EKeys::R, EKeys::Gamepad_FaceButton_Left);
	Will.bStory = Hit(EKeys::Tab, EKeys::Gamepad_DPad_Up);
	Will.bAgain = Hit(EKeys::Enter, EKeys::Gamepad_Special_Right);
	Will.bPause = Player->WasInputKeyJustPressed(EKeys::P);
	return Will;
}

bool AZwHero::Pistol(FZwThingSpec& Out) const
{
	for (const FName Item : Has)
	{
		if (const AZwThing* Thing = Game->Thing(Item); Thing && Thing->Spec.Kind == TEXT("pistol")) { Out = Thing->Spec; return true; }
	}
	return false;
}

int32 AZwHero::Coins() const
{
	int32 Sum = 0;
	for (const FName Item : Has) Sum += Item == TEXT("coin");
	return Sum;
}

void AZwHero::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);
	if (!Game) return;
	if (!bTester) Obey(Keys(), DeltaSeconds);
	if ((FindIn -= DeltaSeconds) <= 0) { FindIn = 0.08f; Find(); }
	if ((FootIn -= DeltaSeconds) <= 0) { FootIn = 1; ComeBack(); }
	if (Health < 100 && IsUp() && GetWorld()->GetTimeSeconds() - LastHurt > 6) Health = FMath::Min(100.f, Health + 12 * DeltaSeconds);
	if (AZwPerson* Body = Game->Dragged())
	{
		// By the collar: the shoulders follow the hand, the rest follows the shoulders.
		USkeletalMeshComponent* Limbs = Body->Body();
		// Face to face with it and going backwards, a hand under each shoulder.
		const FVector Hand = GetActorLocation() + GetActorForwardVector() * 50 - FVector(0, 0, 38), Side = GetActorRightVector();
		FVector Left = Limbs->GetSocketLocation(TEXT("upperarm_l")), Right = Limbs->GetSocketLocation(TEXT("upperarm_r"));
		if (FVector::DotProduct(Right - Left, Side) < 0) Swap(Left, Right);
		if (Anim()) { Anim()->Keep(0, Left - Side * 5); Anim()->Keep(1, Right + Side * 5); }
		const FVector To = (Limbs->GetSocketLocation(TEXT("pelvis")) - GetActorLocation()) * FVector(1, 1, 0);
		if (To.Size() > 20) SetActorRotation(FMath::RInterpTo(GetActorRotation(), FRotator(0, To.Rotation().Yaw, 0), DeltaSeconds, 6));
		const FVector Pull = (Hand - Limbs->GetSocketLocation(TEXT("spine_04"))) * 9;
		Limbs->SetPhysicsLinearVelocity(Pull.GetClampedToMaxSize(520), false, TEXT("spine_04"));
	}
	const bool bClose = bAims && !HiddenIn;
	Arm->TargetArmLength = FMath::FInterpTo(Arm->TargetArmLength, bClose ? 115 : bIsCrouched ? 240 : 290, DeltaSeconds, 9);
	Arm->SocketOffset = FMath::VInterpTo(Arm->SocketOffset, bClose ? FVector(0, 52, 6) : FVector(0, 48, 8), DeltaSeconds, 9);
	Eye->SetFieldOfView(FMath::FInterpTo(Eye->FieldOfView, bClose ? 58 : GetVelocity().Size() > 300 ? 82 : 78, DeltaSeconds, 7));
}

void AZwHero::ComeBack()
{
	UNavigationSystemV1* Ways = UNavigationSystemV1::GetCurrent(GetWorld());
	const ANavigationData* Ground = Ways ? Ways->GetDefaultNavDataInstance() : nullptr;
	if (!Ground || !IsUp() || HiddenIn || UNavigationSystemV1::IsNavigationBeingBuilt(GetWorld())) return;
	FNavLocation Here, Start;
	const FVector Feet = GetActorLocation() - FVector(0, 0, GetCapsuleComponent()->GetScaledCapsuleHalfHeight());
	if (!Ways->ProjectPointToNavigation(Game->Mission->Start, Start, FVector(200, 200, 300))) return;
	if (Ways->ProjectPointToNavigation(Feet, Here, FVector(90, 90, 120)) && Ways->TestPathSync(FPathFindingQuery(this, *Ground, Here.Location, Start.Location)))
	{
		Astray = 0;
		if (GetCharacterMovement()->IsMovingOnGround()) Footing = GetActorLocation();
		return;
	}
	if (++Astray < 4 || Footing.IsZero()) return;
	Astray = 0;
	GetCharacterMovement()->StopMovementImmediately();
	SetActorLocation(Footing, false, nullptr, ETeleportType::TeleportPhysics);
}

void AZwHero::Obey(const FZwWill& Will, float DeltaSeconds)
{
	if (Will.bPause) UGameplayStatics::SetGamePaused(this, !UGameplayStatics::IsGamePaused(this));
	if (Game->IsOver())
	{
		if (Will.bAgain) Game->Again();
		return;
	}
	if (Kick > 0.01f)
	{
		const float Step = Kick * FMath::Min(1.f, DeltaSeconds * 14);
		Kick -= Step;
		AddControllerPitchInput(-Step);
	}
	AddControllerYawInput(Will.Look.X * (bAims ? 0.55f : 1.f));
	AddControllerPitchInput(-Will.Look.Y * (bAims ? 0.55f : 1.f));
	bInstinct = Will.bInstinct;
	if (Will.bStory && Game->Mission->Stories.Num()) Game->Following = (Game->Following + 2) % (Game->Mission->Stories.Num() + 1) - 1;
	if (HiddenIn)
	{
		if (Will.bUse) Game->HideHero(nullptr);
		return;
	}
	const double Now = GetWorld()->GetTimeSeconds();
	const bool bBusy = Now < Busy;
	const bool bHauls = Game->Dragged() != nullptr;

	FZwThingSpec Gun;
	const bool bGun = Pistol(Gun);
	if (Will.bWeapon && bGun && !bHauls) { Draw(!bDrawn); Game->Sound(TEXT("draw"), GetActorLocation()); }
	Aim(Will.bAim);
	if (Anim()) Anim()->Pitch = bAims ? FRotator::NormalizeAxis(GetControlRotation().Pitch) : 0;

	if (Will.bSneak) { if (bIsCrouched) UnCrouch(); else Crouch(); }
	if (bHauls) GetCharacterMovement()->bOrientRotationToMovement = false;
	const bool bRuns = Will.bRun && !bAims && !bHauls && !bIsCrouched;
	GetCharacterMovement()->MaxWalkSpeed = bHauls ? 110 : bRuns ? 480 : bAims ? 150 : 190;
	if (!bBusy) Facing = FVector::ZeroVector;
	else if (!Facing.IsZero()) SetActorRotation(FMath::RInterpTo(GetActorRotation(), FRotator(0, (Facing - GetActorLocation()).Rotation().Yaw, 0), DeltaSeconds, 8));
	if (!bBusy && !Will.Move.IsNearlyZero(0.1))
	{
		Wanted = nullptr;
		if (!Blend.IsNone()) { Blend = NAME_None; Do(NAME_None); }
		const FRotator View(0, GetControlRotation().Yaw, 0);
		const FVector2D Move = Will.Move.GetClampedToMaxSize(1);
		AddMovementInput(View.RotateVector(FVector(Move.X, Move.Y, 0)), Move.Size());
		// Nobody can close a jetty by standing on it.
		Blocked = GetVelocity().Size2D() < 40 ? Blocked + DeltaSeconds : 0;
		if (Blocked > 0.6f) { PassBy(); Blocked = 0; }
		else PassedBy();
	}
	if (bRuns && GetVelocity().Size2D() > 300 && (StepIn -= DeltaSeconds) <= 0)
	{
		StepIn = 0.4f;
		Game->Noise(GetActorLocation(), 420, TEXT("steps"), this);
	}
	if (bBusy || Approach(DeltaSeconds)) return;

	if (Will.bFire)
	{
		if (bAims)
		{
			if (Shoot(Eye->GetComponentLocation() + Eye->GetForwardVector() * Arm->TargetArmLength, Eye->GetComponentLocation() + Eye->GetForwardVector() * 10000, Gun.Silenced)) { Kick += 1.1f; AddControllerYawInput(FMath::FRandRange(-0.25f, 0.25f)); }
		}
		else if (Beside && Beside->IsUp()) Strike();
	}
	if (Will.bReload && bDrawn && Rounds < 12) { Busy = Now + FMath::Max(1.2f, Do(TEXT("reload"))); Rounds = 12; Game->Sound(TEXT("reload"), GetActorLocation()); }
	if (Will.bCoin && Coins() > 0) Toss();
	if (Will.bDrag)
	{
		if (bHauls) Game->Drag(nullptr);
		else if (Beside && !Beside->IsUp()) { Draw(false); Game->Drag(Beside); }
		else if (Beside && Beside->IsUp()) Strike();
	}
	if (Will.bTake && Beside && !Beside->IsUp() && !Beside->bStripped)
	{
		Facing = Beside->Chest();
		Busy = Now + 1.6f * Handle(TEXT("take"), Facing);
		Beside->bStripped = true;
		Game->Crime(this, 1.5f);
		Game->Dress(Beside->Outfit, Beside);
	}
	if (Will.bUse)
	{
		if (Near) { Wanted = Near; WantedFor = 0; }
		else if (Blend.IsNone())
		{
			for (const FZwSpot& Spot : Game->Mission->Spots)
			{
				if (!Spot.Blends.Contains(Outfit) || FVector::Dist(Spot.At, GetActorLocation()) > 190) continue;
				Blend = Spot.Id;
				Draw(false);
				SetActorRotation(FRotator(0, Spot.Yaw, 0));
				Do(Spot.Act);
				break;
			}
		}
	}
}

bool AZwHero::Approach(float DeltaSeconds)
{
	if (!Wanted) return false;
	const FVector To = (Wanted->Middle() - GetActorLocation()) * FVector(1, 1, 0);
	const bool bStuck = (WantedFor += DeltaSeconds) > 0.35f && GetVelocity().Size2D() < 20;
	// Doors and ways out answer at once; what is taken in the hand has to be in reach of it.
	if (Wanted->IsHandled() && To.Size() > 58 && !bStuck && WantedFor < 1.6f)
	{
		AddMovementInput(To.GetSafeNormal(), 0.8f);
		return true;
	}
	AZwThing* Thing = Wanted;
	Wanted = nullptr;
	Facing = Thing->Middle();
	const double Now = GetWorld()->GetTimeSeconds();
	const float Seconds = Thing->Use(this);
	if (Seconds > 0) { Busy = Now + Seconds * 1.6f; GetCharacterMovement()->StopActiveMovement(); }
	return true;
}

void AZwHero::Strike()
{
	const double Now = GetWorld()->GetTimeSeconds();
	AZwPerson* Who = Beside;
	const FVector To = (Who->GetActorLocation() - GetActorLocation()).GetSafeNormal2D();
	const bool bBehind = FVector::DotProduct(Who->GetActorForwardVector(), To) > 0.25f;
	Facing = Who->GetActorLocation();
	const bool bWire = bBehind && Has.ContainsByPredicate([this](FName Item) { const AZwThing* Thing = Game->Thing(Item); return Thing && Thing->Spec.Kind == TEXT("wire"); });
	const float Seconds = Do(bBehind ? TEXT("choke") : TEXT("strike"));
	Busy = Now + FMath::Clamp(Seconds, 0.6f, 2.2f);
	Game->Crime(this, 2.5f);
	const AZwMind* Mind = Cast<AZwMind>(Who->GetController());
	// Whoever sees it coming fights back once.
	if (!bBehind && Mind && Mind->Mood == EZwMood::Fight && FMath::FRand() < 0.35f) { Who->Do(TEXT("strike")); Hurt(20, Who, FVector::ZeroVector, NAME_None); }
	else Who->Fall(bWire, false);
	Game->Noise(GetActorLocation(), bBehind ? 160 : 380, TEXT("thud"), this);
	Game->Sound(bBehind ? TEXT("choke") : TEXT("punch"), Who->GetActorLocation());
}

void AZwHero::Toss()
{
	Has.RemoveSingle(TEXT("coin"));
	Do(TEXT("throw"));
	FHitResult Hit;
	FCollisionQueryParams Without(FName(TEXT("ZwToss")), false, this);
	if (Skin) Without.AddIgnoredActor(Skin);
	const FVector From = Eye->GetComponentLocation(), Far = From + Eye->GetForwardVector() * 1600;
	const FVector At = GetWorld()->LineTraceSingleByChannel(Hit, From, Far, ECC_Visibility, Without) ? Hit.ImpactPoint : Far;
	FTimerHandle Later;
	GetWorldTimerManager().SetTimer(Later, FTimerDelegate::CreateWeakLambda(this, [this, At] { Game->Sound(TEXT("coin"), At); Game->Noise(At, 1100, TEXT("coin"), nullptr); }), 0.7f, false);
}

void AZwHero::Find()
{
	Near = nullptr;
	Beside = nullptr;
	Offer = Lacks = OfferBody = FString();
	if (HiddenIn) { Offer = TEXT("Get out"); return; }
	const FVector From = GetActorLocation(), Ahead = FRotator(0, GetControlRotation().Yaw, 0).Vector();
	float Best = -1;
	for (AZwThing* Thing : Game->Things)
	{
		const FVector To = Thing->Middle() - From;
		const float Reach = Thing->Spec.Kind == TEXT("exit") ? 260 : 185;
		if (To.Size2D() > Reach || FMath::Abs(To.Z) > 160) continue;
		FString Missing;
		const FString Can = Thing->Offer(this, Missing);
		if (Can.IsEmpty()) continue;
		const float Score = FVector::DotProduct(To.GetSafeNormal2D(), Ahead) + 1.2f - To.Size2D() / Reach;
		if (Score > Best) { Best = Score; Near = Thing; Offer = Can; Lacks = Missing; }
	}
	float Closest = 175;
	for (AZwPerson* Who : Game->People)
	{
		if (Who->bHidden || Who == Game->Dragged()) continue;
		const FVector At = Who->IsUp() ? Who->GetActorLocation() : Who->Body()->GetSocketLocation(TEXT("pelvis"));
		const FVector To = At - From;
		if (To.Size2D() > Closest || FMath::Abs(To.Z) > 150) continue;
		if (Who->IsUp() && FVector::DotProduct(To.GetSafeNormal2D(), Ahead) < 0.2f) continue;
		Closest = To.Size2D();
		Beside = Who;
	}
	if (Offer.IsEmpty() && Blend.IsNone())
	{
		for (const FZwSpot& Spot : Game->Mission->Spots) if (Spot.Blends.Contains(Outfit) && FVector::Dist(Spot.At, From) < 190) { Offer = TEXT("Blend in"); break; }
	}
	if (Beside) OfferBody = Beside->IsUp() ? TEXT("up") : TEXT("down");
}
