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
#include "Kismet/GameplayStaticsTypes.h"
#include "Navigation/CrowdManager.h"
#include "NavigationSystem.h"

AZwHero::AZwHero()
{
	// The key that pauses also has to end the pause.
	PrimaryActorTick.bTickEvenWhenPaused = true;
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
		if (APlayerCameraManager* Camera = Player->PlayerCameraManager)
		{
			Camera->ViewPitchMin = -65;
			Camera->ViewPitchMax = 60;
		}
	}
}

void AZwHero::UnPossessed()
{
	if (UCrowdManager* Crowd = UCrowdManager::GetCurrent(GetWorld())) Crowd->UnregisterAgent(this);
	Super::UnPossessed();
}

void AZwHero::EndPlay(const EEndPlayReason::Type Reason)
{
	if (UCrowdManager* Crowd = UCrowdManager::GetCurrent(GetWorld())) Crowd->UnregisterAgent(this);
	Super::EndPlay(Reason);
}

void AZwHero::GetCrowdAgentCollisions(float& Radius, float& Half) const { GetCapsuleComponent()->GetScaledCapsuleSize(Radius, Half); }
float AZwHero::GetCrowdAgentMaxSpeed() const { return GetCharacterMovement()->GetMaxSpeed(); }

void AZwHero::Choose()
{
	GlanceIn = 0.15f;
	Watched = nullptr;
	Interest = 0.9f;
	if (bAims) { Glance = Eyes() + GetControlRotation().Vector() * 2000; Interest = 1; return; }
	if (AZwThing* Thing = IsValid(Wanted) ? Wanted.Get() : Near.Get()) { Glance = Thing->Middle(); return; }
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
	if (UGameplayStatics::IsGamePaused(this))
	{
		if (Keys().bPause) UGameplayStatics::SetGamePaused(this, false);
		return;
	}
	Super::Tick(DeltaSeconds);
	if (!Game) return;
	if (!bTester) Obey(Keys(), DeltaSeconds);
	if ((FindIn -= DeltaSeconds) <= 0) { FindIn = 0.08f; Find(); }
	if ((FootIn -= DeltaSeconds) <= 0) { FootIn = 1; ComeBack(); }
	// Nobody bars the way for good, such as on narrow stairs.
	const bool bPushes = !GetCharacterMovement()->GetCurrentAcceleration().IsNearlyZero();
	Pushing = bPushes && GetVelocity().Size2D() < 30 ? Pushing + DeltaSeconds : 0;
	if (Pushing > 0.35f) PassBy();
	else if (GetVelocity().Size2D() > 60) PassedBy();
	if (Health < 100 && IsUp() && GetWorld()->GetTimeSeconds() - LastHurt > 6) Health = FMath::Min(100.f, Health + 12 * DeltaSeconds);
	if (AZwPerson* Body = Game->Dragged())
	{
		// From behind its head, going backwards, a hand under each shoulder. The rest follows the shoulders.
		USkeletalMeshComponent* Limbs = Body->Body();
		if (HoldsFor >= 0)
		{
			HoldsFor += DeltaSeconds;
			const FVector Feet = GetActorLocation() - FVector(0, 0, GetCapsuleComponent()->GetScaledCapsuleHalfHeight()), Hips = Limbs->GetSocketLocation(TEXT("pelvis"));
			// It comes up in the hands, and is not torn off the ground.
			const float Holds = FMath::SmoothStep(0.2f, 1.1f, HoldsFor);
			// Each sixtieth leaves the same share of the speed still to go.
			const float Frames = DeltaSeconds * 60.f;
			const float Lift = Frames == 1.f ? Holds : 1.f - FMath::Pow(1.f - Holds, Frames);
			for (int32 i = 0; i < 2; ++i)
			{
				const FName Shoulder = i ? TEXT("upperarm_r") : TEXT("upperarm_l");
				const FVector At = Limbs->GetSocketLocation(Shoulder), To = Feet + GetActorForwardVector() * 40 + GetActorRightVector() * (i ? 17 : -17) + FVector(0, 0, 60);
				Limbs->SetPhysicsLinearVelocity(FMath::Lerp(Limbs->GetPhysicsLinearVelocity(Shoulder), ((To - At) * 9).GetClampedToMaxSize(320), Lift), false, Shoulder);
				if (Anim()) Anim()->Keep(i, At + (Hips - At).GetSafeNormal() * 7 - FVector(0, 0, 3));
			}
			const FVector Chest = Limbs->GetSocketLocation(TEXT("spine_04")), Up = Feet + GetActorForwardVector() * 52 + FVector(0, 0, 50);
			Limbs->SetPhysicsLinearVelocity(FMath::Lerp(Limbs->GetPhysicsLinearVelocity(TEXT("spine_04")), ((Up - Chest) * 9).GetClampedToMaxSize(320), Lift), false, TEXT("spine_04"));
			const FVector Along = (Hips - GetActorLocation()) * FVector(1, 1, 0);
			if (Along.Size() > 20) SetActorRotation(FMath::RInterpTo(GetActorRotation(), FRotator(0, Along.Rotation().Yaw, 0), DeltaSeconds, 5));
		}
	}
	else
	{
		FetchFor = 0;
		HoldsFor = -1;
	}
	const bool bClose = bAims && !HiddenIn;
	Arm->TargetArmLength = FMath::FInterpTo(Arm->TargetArmLength, bClose ? 115 : bIsCrouched ? 240 : 290, DeltaSeconds, 9);
	Arm->SocketOffset = FMath::VInterpTo(Arm->SocketOffset, bClose ? FVector(0, 52, 6) : FVector(0, 48, 8), DeltaSeconds, 9);
	Eye->SetFieldOfView(FMath::FInterpTo(Eye->FieldOfView, bClose ? 58 : GetVelocity().Size() > 300 ? 82 : 78, DeltaSeconds, 7));
}

void AZwHero::CalcCamera(float DeltaSeconds, FMinimalViewInfo& View)
{
	Super::CalcCamera(DeltaSeconds, View);
	// As far as the hero's back, or as the nearest thing that has a body: what is cut must never be a wall.
	const FRotationMatrix Turned(View.Rotation);
	const FVector Ahead = Turned.GetScaledAxis(EAxis::X), Right = Turned.GetScaledAxis(EAxis::Y), Up = Turned.GetScaledAxis(EAxis::Z);
	const float Far = FVector::DotProduct(GetActorLocation() - View.Location, Ahead) - 75;
	float Free = FMath::Max(10.f, Far);
	const bool bStill = View.Location.Equals(LensAt, 2) && View.Rotation.Equals(LensTurn, 0.5f) && FMath::Abs(Far - LensFar) < 2;
	if (Free > 10 && bStill && (LensIn -= DeltaSeconds) > 0) Free = LensFree;
	else if (Free > 10)
	{
		const float Reach = Far + 20, Wide = FMath::Tan(FMath::DegreesToRadians(View.FOV / 2)), High = Wide / FMath::Max(1.f, View.AspectRatio);
		FCollisionQueryParams Without(FName(TEXT("ZwLens")), false, this);
		if (Skin) Without.AddIgnoredActor(Skin);
		// One box holding all fifteen sweeps: if nothing solid is inside it, none of them can hit.
		const FCollisionShape Box = FCollisionShape::MakeBox(FVector(Reach * 0.5f + 9.f, Wide * Reach + 9.f, High * Reach + 9.f));
		if (GetWorld()->OverlapBlockingTestByChannel(View.Location + Ahead * (Reach * 0.5f), View.Rotation.Quaternion(), ECC_Camera, Box, Without))
		{
			for (int32 i = 0; i < 15; ++i)
			{
				const FVector To = View.Location + (Ahead + Right * Wide * (i % 5 - 2) / 2 + Up * High * (i / 5 - 1)) * Reach;
				FHitResult Hit;
				if (GetWorld()->SweepSingleByChannel(Hit, View.Location, To, FQuat::Identity, ECC_Camera, FCollisionShape::MakeSphere(9), Without)) Free = FMath::Min(Free, Hit.Time * Reach - 25);
			}
		}
		LensAt = View.Location;
		LensTurn = View.Rotation;
		LensFar = Far;
		LensFree = Free;
		LensIn = 0.15f;
	}
	else { LensFar = Far; LensFree = Free; LensIn = 0; }
	// At once where something comes near, and slowly out again.
	Begins = FMath::Max(10.f, FMath::Min(Free, FMath::FInterpTo(Begins, Free, DeltaSeconds, 4)));
	View.PerspectiveNearClipPlane = Begins;
}

void AZwHero::ComeBack()
{
	UNavigationSystemV1* Ways = UNavigationSystemV1::GetCurrent(GetWorld());
	const ANavigationData* Ground = Ways ? Ways->GetDefaultNavDataInstance() : nullptr;
	if (!Ground || !IsUp() || HiddenIn || bSeated || IsSettling() || UNavigationSystemV1::IsNavigationBeingBuilt(GetWorld())) return;
	FNavLocation Here;
	FVector Start;
	const FVector Feet = GetActorLocation() - FVector(0, 0, GetCapsuleComponent()->GetScaledCapsuleHalfHeight());
	if (!Game->WayStart(Start)) return;
	if (Ways->ProjectPointToNavigation(Feet, Here, FVector(90, 90, 120)) && Ways->TestPathSync(FPathFindingQuery(this, *Ground, Here.Location, Start)))
	{
		Astray = 0;
		if (GetCharacterMovement()->IsMovingOnGround()) Footing = GetActorLocation();
		return;
	}
	if (++Astray < 4 || Footing.IsZero()) return;
	Astray = 0;
	GetCharacterMovement()->StopMovementImmediately();
	SetActorLocation(Footing, false, nullptr, ETeleportType::TeleportPhysics);
	RefreshPose();
}

void AZwHero::Obey(const FZwWill& Will, float DeltaSeconds)
{
	if (Will.bPause && !Game->IsOver()) UGameplayStatics::SetGamePaused(this, true);
	if (Game->IsOver())
	{
		if (Will.bAgain) Game->Again();
		return;
	}
	if (Kick > 0.01f)
	{
		// At sixty pictures a second this takes the same kick as before.
		const float Frames = DeltaSeconds * 60.f;
		const float Step = Kick * (Frames == 1.f ? DeltaSeconds * 14 : 1.f - FMath::Pow(1.f - (1.f / 60.f) * 14, Frames));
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
	if (Loaded > 0 && Now >= Loaded) { Rounds = 12; Loaded = 0; }
	const bool bHauls = Game->Dragged() != nullptr;

	FZwThingSpec Gun;
	const bool bGun = Pistol(Gun);
	if (Will.bWeapon && bGun && !bHauls && !bBusy && !bSeated && !IsSettling())
	{
		if (!Blend.IsNone()) Blend = NAME_None;
		Draw(!bDrawn);
		Game->Sound(TEXT("draw"), GetActorLocation());
	}
	Aim(Will.bAim && !bBusy && !bSeated && !IsSettling() && !bHauls);
	if (Anim()) Anim()->Pitch = bAims ? FRotator::NormalizeAxis(GetControlRotation().Pitch) : 0;

	if (Will.bSneak && !bSeated && !IsSettling() && !bHauls)
	{
		if (!Blend.IsNone()) { Blend = NAME_None; Do(NAME_None); }
		if (bIsCrouched) UnCrouch(); else Crouch();
	}
	if (bHauls) GetCharacterMovement()->bOrientRotationToMovement = HoldsFor < 0;
	const bool bRuns = Will.bRun && !bAims && !bHauls && !bIsCrouched;
	GetCharacterMovement()->MaxWalkSpeed = bHauls && HoldsFor >= 0 ? 85 : bRuns ? 480 : bAims ? 150 : 190;
	if (bHauls && !Will.bDrag && !Fetch(DeltaSeconds)) return;
	if (!bBusy) Facing = FVector::ZeroVector;
	else if (!Facing.IsZero()) SetActorRotation(FMath::RInterpTo(GetActorRotation(), FRotator(0, (Facing - GetActorLocation()).Rotation().Yaw, 0), DeltaSeconds, 8));
	if (IsSettling()) return;
	if (bSeated && !Will.Move.IsNearlyZero(0.1))
	{
		Blend = NAME_None;
		Settle(WayNear(GetActorLocation() - FVector(0, 0, GetCapsuleComponent()->GetScaledCapsuleHalfHeight())), GetActorRotation().Yaw, false);
		return;
	}
	if (!bBusy && !Will.Move.IsNearlyZero(0.1))
	{
		if (!Blend.IsNone()) { Blend = NAME_None; Do(NAME_None); }
		const FRotator View(0, GetControlRotation().Yaw, 0);
		const FVector2D Move = Will.Move.GetClampedToMaxSize(1);
		const FVector Along = View.RotateVector(FVector(Move.X, Move.Y, 0));
		// Whoever walks on towards a thing still wants it.
		if (IsValid(Wanted) && FVector::DotProduct(Along.GetSafeNormal2D(), (Wanted->Middle() - GetActorLocation()).GetSafeNormal2D()) < 0.3) Wanted = nullptr;
		AddMovementInput(Along, Move.Size());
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
		if (bAims && ShowIn < 0)
		{
			if (Shoot(Eye->GetComponentLocation() + Eye->GetForwardVector() * Arm->TargetArmLength, Eye->GetComponentLocation() + Eye->GetForwardVector() * 10000, Gun.Silenced)) { Kick += 1.1f; AddControllerYawInput(FMath::FRandRange(-0.25f, 0.25f)); }
		}
		else if (!bHauls && Beside && Beside->IsUp()) Strike();
		else if (!bHauls && Beside && !Beside->bDead) Finish();
	}
	if (Will.bReload && bDrawn && !bHauls && Rounds < 12) { Busy = Loaded = Now + FMath::Max(1.2f, Do(TEXT("reload"))); Game->Sound(TEXT("reload"), GetActorLocation()); }
	if (Will.bCoin && !bHauls && Coins() > 0) Toss();
	if (Will.bDrag)
	{
		if (bHauls) Game->Drag(nullptr);
		else if (Beside && !Beside->IsUp()) { Draw(false); Game->Drag(Beside); }
		else if (Beside && Beside->IsUp()) Strike();
	}
	if (Will.bTake && !bHauls && Beside && !Beside->IsUp() && !Beside->bStripped)
	{
		Facing = Beside->Chest();
		Busy = Now + 1.6f * Handle(TEXT("take"), Facing);
		Beside->bStripped = true;
		Game->Crime(this, 1.5f);
		Game->Dress(Beside->Outfit, Beside);
	}
	if (Will.bUse)
	{
		// What needs no hand on it answers in passing.
		if (Near && (!bHauls || Near->Spec.Kind == TEXT("container") || Near->Spec.Kind == TEXT("door"))) { Wanted = Near; WantedFor = 0; if (!Near->IsHandled()) Approach(DeltaSeconds); }
		else if (!bHauls && Blend.IsNone())
		{
			const bool bSeenFighting = Game->People.ContainsByPredicate([this](const AZwPerson* Who)
			{
				const AZwMind* Mind = Who->IsUp() ? Cast<AZwMind>(Who->GetController()) : nullptr;
				return Mind && Mind->Mood == EZwMood::Fight && Mind->Sees(Chest(), this, 3000);
			});
			if (!bSeenFighting) for (const FZwSpot& Spot : Game->Mission->Spots)
			{
				if (!Spot.Blends.Contains(Outfit) || FVector::Dist(Spot.At, GetActorLocation()) > 190) continue;
				Blend = Spot.Id;
				Draw(false);
				if (Spot.Seat) Settle(Spot.At, Spot.Yaw, true);
				else SetActorRotation(FRotator(0, Spot.Yaw, 0));
				Do(Spot.Act);
				break;
			}
		}
	}
}

bool AZwHero::Fetch(float DeltaSeconds)
{
	if (HoldsFor >= 0) return HoldsFor > 0.9f;
	const USkeletalMeshComponent* Limbs = Game->Dragged()->Body();
	const FVector Head = Limbs->GetSocketLocation(TEXT("head")), Along = (Head - Limbs->GetSocketLocation(TEXT("pelvis"))).GetSafeNormal2D();
	const FVector To = (Head + Along * 22 - GetActorLocation()) * FVector(1, 1, 0);
	// Where a wall is in the way, the hands take hold from where the feet got to.
	const bool bStuck = (FetchFor += DeltaSeconds) > 0.5f && GetVelocity().Size2D() < 20;
	if (To.Size() < 16 || bStuck || FetchFor > 3) HoldsFor = 0;
	else AddMovementInput(To.GetSafeNormal(), FMath::Clamp(To.Size() / 60, 0.5, 1.0));
	return false;
}

bool AZwHero::Approach(float DeltaSeconds)
{
	if (!IsValid(Wanted)) return false;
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
	// The wire is for who the mission is about. Everybody else only sleeps.
	const bool bWire = bBehind && Who->Spec.Role == TEXT("target") && Has.ContainsByPredicate([this](FName Item) { const AZwThing* Thing = Game->Thing(Item); return Thing && Thing->Spec.Kind == TEXT("wire"); });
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

void AZwHero::Finish()
{
	// With bare hands, for whoever lies there: they would come round otherwise, and nobody is without a way to end it.
	AZwPerson* Who = Beside;
	Facing = Who->Chest();
	Busy = GetWorld()->GetTimeSeconds() + FMath::Clamp(Handle(TEXT("take"), Facing) * 1.8f, 0.8f, 2.f);
	Game->Crime(this, 2.5f);
	Game->Noise(GetActorLocation(), 160, TEXT("thud"), this);
	Game->Sound(TEXT("choke"), Who->GetActorLocation());
	Who->Fall(true, false);
}

void AZwHero::Toss()
{
	Has.RemoveSingle(TEXT("coin"));
	Do(TEXT("throw"));
	FHitResult Hit;
	FCollisionQueryParams Without(FName(TEXT("ZwToss")), false, this);
	if (Skin) Without.AddIgnoredActor(Skin);
	// Thrown at what the eye is on, or at the ground below where a throw ends. It flies in an arc, and lands on what is in its way.
	const FVector View = Eye->GetForwardVector(), From = Eye->GetComponentLocation() + View * Arm->TargetArmLength, Far = From + View * 1600;
	const bool bAt = GetWorld()->LineTraceSingleByChannel(Hit, From, Far, ECC_Visibility, Without) || GetWorld()->LineTraceSingleByChannel(Hit, Far, Far - FVector(0, 0, 5000), ECC_Visibility, Without);
	const FVector Hand = Chest() + GetActorForwardVector() * 30;
	FVector Speed;
	if (!UGameplayStatics::SuggestProjectileVelocity_CustomArc(this, Speed, Hand, bAt ? Hit.ImpactPoint : Far)) return;
	FPredictProjectilePathParams Throw(2, Hand, Speed, 6, ECC_Visibility, this);
	if (Skin) Throw.ActorsToIgnore.Add(Skin);
	FPredictProjectilePathResult Flight;
	UGameplayStatics::PredictProjectilePath(this, Throw, Flight);
	const FVector At = Flight.LastTraceDestination.Location;
	FTimerHandle Later;
	GetWorldTimerManager().SetTimer(Later, FTimerDelegate::CreateWeakLambda(this, [this, At] { if (IsValid(Game)) { Game->Sound(TEXT("coin"), At); Game->Noise(At, 1100, TEXT("coin"), nullptr); } }), 0.35f + Flight.LastTraceDestination.Time, false);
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
		if (Thing->IsHidden()) continue;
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
		if (Who->IsUp())
		{
			if (FVector::DotProduct(To.GetSafeNormal2D(), Ahead) < 0.2f) continue;
			FCollisionQueryParams Without(FName(TEXT("ZwReach")), false, this);
			if (Skin) Without.AddIgnoredActor(Skin);
			Without.AddIgnoredActor(Who);
			if (Who->Skin) Without.AddIgnoredActor(Who->Skin);
			if (GetWorld()->LineTraceTestByChannel(Eyes(), Who->Chest(), ECC_Visibility, Without)) continue;
		}
		Closest = To.Size2D();
		Beside = Who;
	}
	if (Offer.IsEmpty() && Blend.IsNone())
	{
		for (const FZwSpot& Spot : Game->Mission->Spots) if (Spot.Blends.Contains(Outfit) && FVector::Dist(Spot.At, From) < 190) { Offer = TEXT("Blend in"); break; }
	}
	if (Beside) OfferBody = Beside->IsUp() ? TEXT("up") : TEXT("down");
}
