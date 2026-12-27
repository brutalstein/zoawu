#include "ZwTester.h"

#if UE_BUILD_SHIPPING
AZwTester::AZwTester() = default;
void AZwTester::Tick(float DeltaSeconds) { Super::Tick(DeltaSeconds); }
#else
#include "ZwGame.h"
#include "ZwHero.h"
#include "ZwMind.h"
#include "ZwThing.h"
#include "ZwAnim.h"
#include "ZwEar.h"
#include "Camera/CameraActor.h"
#include "Camera/CameraComponent.h"
#include "GameFramework/HUD.h"
#include "GameFramework/PlayerController.h"
#include "GameFramework/WorldSettings.h"
#include "HAL/PlatformMisc.h"
#include "InputKeyEventArgs.h"
#include "Kismet/GameplayStatics.h"
#include "Misc/CommandLine.h"
#include "NavigationPath.h"
#include "NavigationSystem.h"
#include "DynamicRHI.h"
#include "RenderTimer.h"
#include "UnrealClient.h"

AZwTester::AZwTester() { PrimaryActorTick.bCanEverTick = true; }

void AZwTester::Begin(AZwGame* InGame)
{
	Game = InGame;
	Post = Game->Mission->Start;
	Game->Hero->bTester = true;
	Game->bGhost = FParse::Param(FCommandLine::Get(), TEXT("ZwGhost"));
	bFaces = FParse::Param(FCommandLine::Get(), TEXT("ZwFaces"));
	bBody = FParse::Param(FCommandLine::Get(), TEXT("ZwBody"));
	if (bFaces || bBody) Game->bGhost = true;
	SetTickableWhenPaused(bBody);
	FParse::Value(FCommandLine::Get(), TEXT("ZwFast="), Fast);
	GetWorldSettings()->SetTimeDilation(FMath::Clamp(Fast, 1.f, 8.f));
	TArray<FString> Facts;
	FString Story;
	if (FParse::Value(FCommandLine::Get(), TEXT("ZwWay="), Story))
	{
		const FZwStory* Found = Game->Mission->Stories.FindByPredicate([&](const FZwStory& Each) { return Each.Id == FName(*Story); });
		if (!Found) { Stop(TEXT("there is no story ") + Story); return; }
		for (const FZwStep& Step : Found->Steps) Facts.Add(Step.When);
	}
	for (const FZwGoal& Each : Game->Mission->Goals) if (!Each.Optional && Each.When != TEXT("left")) Facts.Add(Each.When);
	Facts.Add(TEXT("left"));
	for (int32 i = Facts.Num() - 1; i >= 0; --i) Plan.Add(Facts[i]);
}

TArray<FVector> AZwTester::WayTo(const FVector& Point) const
{
	// What lies on a table is reached from beside the table.
	const FVector Here = Game->Hero->GetActorLocation();
	const UNavigationSystemV1* Ground = UNavigationSystemV1::GetCurrent(GetWorld());
	for (const float Ring : { 0.f, 60.f, 110.f, 150.f })
	{
		TArray<FVector> Best;
		double Shortest = MAX_dbl;
		for (int32 i = 0; i < (Ring > 0 ? 8 : 1); ++i)
		{
			// The floor below it, and not the one of the room above.
			FNavLocation Floor;
			const FVector To = Point + FRotator(0, i * 45, 0).RotateVector(FVector(Ring, 0, 0));
			if (!Ground || !Ground->ProjectPointToNavigation(To - FVector(0, 0, 80), Floor, FVector(50, 50, 140))) continue;
			UNavigationPath* Path = UNavigationSystemV1::FindPathToLocationSynchronously(GetWorld(), Here, Floor.Location);
			if (!Path || !Path->IsValid() || Path->IsPartial() || FVector::Dist2D(Path->PathPoints.Last(), Point) > 170 || FMath::Abs(Path->PathPoints.Last().Z - Floor.Location.Z) > 60 || Path->GetPathLength() >= Shortest) continue;
			Shortest = Path->GetPathLength();
			Best = Path->PathPoints;
		}
		if (Best.Num()) return Best;
	}
	return {};
}

void AZwTester::Survey()
{
	// Whoever stands somewhere has to get there. What lies on a table and who sits at it are reached from beside.
	const auto Reach = [&](const FVector& Point, double Near = 170) { const TArray<FVector> Path = WayTo(Point); return Path.Num() && FVector::Dist2D(Path.Last(), Point) <= Near; };
	int32 Lost = 0;
	for (const FZwSpot& Spot : Game->Mission->Spots) if (!Reach(Spot.At, Spot.Seat ? 170 : 115)) { ++Lost; Note(FString::Printf(TEXT("unreachable spot %s"), *Spot.Id.ToString())); }
	for (const AZwThing* Thing : Game->Things) if (!Thing->IsHidden() && !Reach(Thing->GetActorLocation())) { ++Lost; Note(FString::Printf(TEXT("unreachable thing %s"), *Thing->Spec.Id.ToString())); }
	Note(FString::Printf(TEXT("people=%d of %d spots=%d things=%d lost=%d"), Game->People.Num(), Game->Mission->People.Num(), Game->Mission->Spots.Num(), Game->Things.Num(), Lost));
}

void AZwTester::Portrait(float DeltaSeconds)
{
	const float Before = Since;
	Since += DeltaSeconds;
	const bool bNext = Sitter < 0 || Since > 2.4f;
	if (bNext)
	{
		if (++Sitter >= Game->People.Num()) { Stop(TEXT("everybody was looked at")); return; }
		Since = 0;
	}
	if (!Game->People.IsValidIndex(Sitter)) { Stop(TEXT("everybody was looked at")); return; }
	AZwPerson* Who = Game->People[Sitter];
	if (bNext) Who->RefreshPose();
	const FVector Face = Who->Eyes(), From = Face + Who->GetActorRotation().RotateVector(FVector(95, 22, 2));
	Look(From, Face - FVector(0, 0, 4));
	// The picture needs a moment to become sharp before anybody speaks.
	const auto Is = [&](float At) { return Before < At && Since >= At; };
	if (Is(1.f)) if (const FZwBark* Line = Who->Spec.Barks.FindByPredicate([](const FZwBark& Each) { return !Each.Voice.IsEmpty(); })) Game->Ear->Speak(Line->Voice, Who);
	if (Is(0.9f) || Is(1.4f) || Is(1.9f)) { ++Shots; Picture(*Who->Spec.Id.ToString()); }
}

void AZwTester::Look(const FVector& From, const FVector& To)
{
	if (!Lens) Lens = GetWorld()->SpawnActor<ACameraActor>(From, FRotator::ZeroRotator);
	if (!Lens) return;
	Lens->GetCameraComponent()->SetFieldOfView(bBody ? 58 : 28);
	Lens->GetCameraComponent()->bConstrainAspectRatio = false;
	Lens->SetActorLocationAndRotation(From, (To - From).Rotation());
	APlayerController* Eye = GetWorld()->GetFirstPlayerController();
	Eye->SetViewTarget(Lens);
	if (Eye->GetHUD()) Eye->GetHUD()->bShowHUD = false;
}

void AZwTester::Measure() const
{
	FZwGauge All;
	for (const AZwPerson* Who : Game->People) if (Who->Anim()) All.Add(Who->Anim()->Gauge());
	Note(TEXT("others move: ") + All.Say());
	if (IsValid(Game->Hero) && Game->Hero->Anim()) Note(TEXT("hero moves: ") + Game->Hero->Anim()->Gauge().Say());
	Note(Laws.Say());
	if (Frames.Num() < 100) return;
	TArray<float> By = Frames;
	By.Sort();
	double Whole = 0;
	for (const float Each : By) Whole += Each;
	const auto Of = [&By](double Part) { return By[FMath::Min(By.Num() - 1, static_cast<int32>(By.Num() * Part))]; };
	Note(FString::Printf(TEXT("pace: fps=%.1f usual=%.1f most=%.1f slow=%.1f worst=%.1f game=%.1f draw=%.1f gpu=%.1f frames=%d"),
		1000 * By.Num() / Whole, Of(0.5), Of(0.95), Of(0.99), Of(1), Works[0] / By.Num(), Works[1] / By.Num(), Works[2] / By.Num(), By.Num()));
}

void AZwTester::Clock()
{
	const double Now = FPlatformTime::Seconds();
	const float Took = static_cast<float>((Now - Last) * 1000);
	Last = Now;
	// Writing a picture to disk holds everything up, in no game that a person plays.
	if (--Pictured > 0 || Alive < 8) return;
	Frames.Add(Took);
	Works[0] += FPlatformTime::ToMilliseconds(GGameThreadTime);
	Works[1] += FPlatformTime::ToMilliseconds(GRenderThreadTime);
	Works[2] += FPlatformTime::ToMilliseconds(RHIGetGPUFrameCycles());
}

namespace
{
	struct FScene { const TCHAR* Name; float Seconds; };
	/** What a body has to be able to do in any game. Those after `drag` are other people at what they do. */
	const FScene Scenes[] = {
		{ TEXT("stand"), 2 }, { TEXT("wait"), 40 }, { TEXT("walk"), 2.5f }, { TEXT("bend"), 3 }, { TEXT("run"), 2.5f }, { TEXT("stop"), 1.5f }, { TEXT("about"), 2 },
		{ TEXT("draw"), 1.6f }, { TEXT("lowered"), 2.5f }, { TEXT("aim"), 1.2f }, { TEXT("sweep"), 4 }, { TEXT("strafe"), 2 }, { TEXT("fire"), 1.6f }, { TEXT("reload"), 2.6f }, { TEXT("holster"), 1.4f },
		{ TEXT("low"), 1.2f }, { TEXT("creep"), 2.5f }, { TEXT("low_aim"), 2 }, { TEXT("up"), 1.6f },
		{ TEXT("take_low"), 3 }, { TEXT("take_high"), 3 }, { TEXT("toss"), 2.5f }, { TEXT("drag"), 8 },
		{ TEXT("one"), 3 }, { TEXT("two"), 3 }, { TEXT("three"), 3 }, { TEXT("four"), 3 }, { TEXT("five"), 3 }, { TEXT("six"), 3 },
	};
	constexpr int32 Alone = 23;
}

void AZwTester::Show(float DeltaSeconds)
{
	AZwHero* Hero = Game->Hero;
	APlayerController* Hand = GetWorld()->GetFirstPlayerController();
	const auto Open = [&](const FVector& From, float Yaw, float Far)
	{
		FVector Hit;
		const FVector To = From + FRotator(0, Yaw, 0).Vector() * Far;
		return UNavigationSystemV1::NavigationRaycast(GetWorld(), From, To, Hit) ? static_cast<float>(FVector::Dist2D(From, Hit)) : Far;
	};
	const float Before = Played;
	Played += DeltaSeconds;
	const bool bNew = Scene < 0 || Played > Scenes[Scene].Seconds;
	if (bNew)
	{
		if (Scene < 0)
		{
			// Where there is room on all sides, and light.
			FVector Best = Game->Mission->Start;
			float Most = 0;
			for (const FZwSpot& Spot : Game->Mission->Spots)
			{
				float Least = 1200;
				for (int32 i = 0; i < 8; ++i) Least = FMath::Min(Least, Open(Spot.At, i * 45, 1200));
				if (GetWorld()->LineTraceTestByChannel(Spot.At + FVector(0, 0, 190), Spot.At + FVector(0, 0, 1500), ECC_Visibility)) Least *= 0.4f;
				if (Least > Most) { Most = Least; Best = Spot.At; }
			}
			Stage = Best + FVector(0, 0, 95);
			TSet<FName> Seen;
			for (AZwPerson* Who : Game->People) if (const FName Does = Who->Anim() ? Who->Anim()->Acting() : NAME_None; !Does.IsNone() && !Seen.Contains(Does)) { Seen.Add(Does); Others.Add(Who); }
			int32 Idle = 0;
			for (AZwPerson* Who : Game->People) if (Who->Anim() && !Who->Anim()->IsActing() && !Who->bSeated && Who->GetVelocity().Size2D() < 5 && Idle < 2) { ++Idle; Others.Add(Who); }
			for (AZwPerson* Who : Game->People) if (Who->GetVelocity().Size2D() > 60) Others.Add(Who);
		}
		else Note(FString::Printf(TEXT("showed %s: %s"), Scenes[Scene].Name, *Hero->Anim()->Gauge().Since(Known).Say()));
		Known = Hero->Anim()->Gauge();
		++Scene;
		Played = 0;
		for (const TCHAR* First : { TEXT("stand"), TEXT("bend"), TEXT("draw"), TEXT("low"), TEXT("take_low"), TEXT("drag") })
		{
			if (FString(Scenes[FMath::Min<int32>(Scene, UE_ARRAY_COUNT(Scenes) - 1)].Name) != First) continue;
			Hero->TeleportTo(Stage, FRotator::ZeroRotator);
			Hero->RefreshPose();
			Laws.Put(Hero);
			Hand->SetControlRotation(FRotator::ZeroRotator);
		}
		if (Scene >= UE_ARRAY_COUNT(Scenes) || (Scene >= Alone && Scene - Alone >= Others.Num())) { Measure(); Stop(TEXT("everything was shown")); return; }
	}
	const FString Name = Scenes[Scene].Name;
	const auto Is = [&](const TCHAR* Of) { return Name == Of; };
	const auto When = [&](float Second) { return Before < Second && Played >= Second; };
	FZwWill Will;
	if (Scene < Alone)
	{
		const auto Lay = [&](float High)
		{
			FZwThingSpec Spec;
			Spec.Id = *Name;
			Spec.Name = TEXT("something");
			Spec.Kind = TEXT("tool");
			Spec.Mesh = TEXT("/Engine/BasicShapes/Cylinder.Cylinder");
			Spec.Scale = 0.12f;
			Spec.At = Hero->GetActorLocation() + Hero->GetActorForwardVector() * 115 + FVector(0, 0, High - 90);
			AZwThing* Thing = GetWorld()->SpawnActor<AZwThing>();
			if (!Thing) return;
			Thing->Become(Game, Spec);
			Game->Things.Add(Thing);
		};
		const bool bAims = Is(TEXT("aim")) || Is(TEXT("sweep")) || Is(TEXT("strafe")) || Is(TEXT("fire")) || Is(TEXT("low_aim"));
		Will.bAim = bAims;
		if (Is(TEXT("walk")) || Is(TEXT("creep")) || Is(TEXT("lowered")) || Is(TEXT("drag"))) Will.Move.X = 1;
		if (Is(TEXT("bend")) || Is(TEXT("run"))) { Will.Move.X = 1; Will.bRun = Is(TEXT("run")); Hand->AddYawInput((Is(TEXT("run")) ? 75 : 60) * DeltaSeconds / Hand->GetDeprecatedInputYawScale()); }
		if (Is(TEXT("about"))) { if (bNew) Hand->SetControlRotation(FRotator(0, Hero->GetActorRotation().Yaw + 170, 0)); Will.Move.X = Played < 0.5f; }
		if (Is(TEXT("draw"))) Will.bWeapon = bNew && !Hero->bDrawn;
		if (Is(TEXT("holster"))) Will.bWeapon = bNew && Hero->bDrawn;
		if (Is(TEXT("low_aim"))) Will.bWeapon = When(0.05f) && !Hero->bDrawn;
		if (Is(TEXT("up"))) { Will.bWeapon = bNew && Hero->bDrawn; Will.bSneak = When(0.4f); }
		if (Is(TEXT("sweep"))) Hand->SetControlRotation(FRotator(28 * FMath::Sin(Played * 1.6f), Hand->GetControlRotation().Yaw + 70 * DeltaSeconds, 0));
		if (Is(TEXT("strafe"))) Will.Move.Y = Played < 1 ? 1 : -1;
		if (Is(TEXT("fire"))) { Will.bFire = When(0.2f) || When(0.65f) || When(1.1f); if (bNew) Hand->SetControlRotation(FRotator(0, Hand->GetControlRotation().Yaw, 0)); }
		if (Is(TEXT("reload"))) Will.bReload = bNew;
		if (Is(TEXT("low"))) Will.bSneak = bNew;
		if (Is(TEXT("toss"))) { if (bNew) Hero->Has.Add(TEXT("coin")); Will.bCoin = When(0.4f); }
		if (Is(TEXT("take_low")) || Is(TEXT("take_high"))) { if (bNew) Lay(Is(TEXT("take_low")) ? 10 : 100); Will.bUse = When(0.5f); }
		if (Is(TEXT("drag")))
		{
			if (bNew && Game->People.Num())
			{
				AZwPerson* Who = Game->People.Last();
				Who->TeleportTo(Hero->GetActorLocation() + Hero->GetActorForwardVector() * 85, FRotator(0, Hero->GetActorRotation().Yaw + 180, 0), false, true);
				Who->RefreshPose();
				Laws.Put(Who);
				Who->Fall(false, true, Hero->GetActorForwardVector() * 60);
			}
			if (When(1.f) && Game->People.Num()) Game->Drag(Game->People.Last());
		}
		if (Is(TEXT("drag")) && Played + DeltaSeconds > Scenes[Scene].Seconds) Game->Drag(nullptr);
		Hero->Obey(Will, DeltaSeconds);
		const FVector Middle = Hero->GetActorLocation() - FVector(0, 0, Hero->bIsCrouched ? -5 : 4);
		if (bNew)
		{
			// Beside or before the body, where nothing grows or stands between.
			float Most = 0;
			for (const float Turn : { 50.f, -50.f, 90.f, -90.f, 20.f, 130.f, -130.f })
			{
				const float Yaw = Hero->GetActorRotation().Yaw + Turn, Free = Open(Hero->GetActorLocation() - FVector(0, 0, 88), Yaw, 360);
				if (Free > Most + 20) { Most = Free; Beside = FRotator(0, Yaw, 0).RotateVector(FVector(360, 0, 25)); }
			}
		}
		Look(Middle + Beside, Middle);
	}
	else if (AZwPerson* Who = Others[Scene - Alone].Get())
	{
		if (bNew) Who->RefreshPose();
		const FVector Middle = Who->GetActorLocation() - FVector(0, 0, 4);
		if (bNew)
		{
			// From the side with the most room, and never from behind what stands there.
			FCollisionQueryParams Without(FName(TEXT("ZwShow")), false, Who);
			if (Who->Skin) Without.AddIgnoredActor(Who->Skin);
			float Most = 0;
			for (const float Turn : { 35.f, -35.f, 75.f, -75.f, 120.f, -120.f, 180.f })
			{
				// From the head: what a body leans on or works at stands lower.
				const FVector Head = Who->Eyes(), Off = FRotator(0, Who->GetActorRotation().Yaw + Turn, 0).RotateVector(FVector(290, 0, 10));
				FHitResult Wall;
				const float Free = GetWorld()->SweepSingleByChannel(Wall, Head, Head + Off, FQuat::Identity, ECC_Visibility, FCollisionShape::MakeSphere(14), Without) ? Wall.Time : 1;
				if (Free > Most + 0.05f) { Most = Free; Beside = Head + Off * Free - Middle; }
			}
			Note(FString::Printf(TEXT("%s is %s, who does %s"), *Name, *Who->Spec.Id.ToString(), *Who->Anim()->Acting().ToString()));
		}
		Look(Middle + Beside, Middle);
	}
	if (++Frame % (Is(TEXT("wait")) ? 20 : 2) == 0) { ++Shots; Picture(*Name); }
}

void AZwTester::Stop(const FString& Why)
{
	if (bEnded) return;
	bEnded = true;
	Since = 0;
	if (!bFaces && !bBody) Measure();
	Note(FString::Printf(TEXT("over won=%d %s"), Game->End && Game->End->bWon, *Why));
	++Shots;
	Picture(TEXT("end"));
}

void AZwTester::Note(const FString& Text) const { UE_LOG(LogTemp, Display, TEXT("ZoawuPlay test %.1f %s"), Alive, *Text); }

void AZwTester::Picture(const TCHAR* Name)
{
	Pictured = 12;
	FString Folder;
	FParse::Value(FCommandLine::Get(), TEXT("ZwShots="), Folder);
	FScreenshotRequest::RequestScreenshot(FPaths::ProjectSavedDir() / TEXT("Play") / Folder / FString::Printf(TEXT("%03d_%s.%s"), Shots, Name, bBody ? TEXT("jpg") : TEXT("png")), !bBody && !bFaces, false);
}

bool AZwTester::Walk(const FVector& To, float Near, FZwWill& Will)
{
	AZwHero* Hero = Game->Hero;
	const FVector Here = Hero->GetActorLocation();
	// Right above it, on another floor, is not there.
	const bool bLevel = FMath::Abs(Here.Z - To.Z) < 200;
	if (bLevel && FVector::Dist2D(Here, To) < Near) return true;
	if (!Goal.Equals(To, 120) || At >= Way.Num())
	{
		Goal = To;
		At = 1;
		Way = WayTo(To);
		if (!Way.Num())
		{
			Way = { Here, To };
			Note(FString::Printf(TEXT("finds no way from %s to %s"), *Here.ToCompactString(), *To.ToCompactString()));
		}
	}
	while (At < Way.Num() && FVector::Dist2D(Here, Way[At]) < 60) ++At;
	if (bLevel && At >= Way.Num() && Way.Num() && FVector::Dist2D(Way.Last(), To) > Near && FVector::Dist2D(Here, Way.Last()) < 70) return true;
	const FVector Next = At < Way.Num() ? Way[At] : To;
	const FRotator View = Hero->GetControlRotation();
	const float Turn = FRotator::NormalizeAxis((Next - Here).Rotation().Yaw - View.Yaw);
	Will.Look.X = FMath::Clamp(Turn * 0.12f, -4.f, 4.f);
	Will.Look.Y = FMath::Clamp((FRotator::NormalizeAxis(View.Pitch) + 8) * -0.05f, -1.f, 1.f);
	const FVector Local = FRotator(0, -View.Yaw, 0).RotateVector((Next - Here).GetSafeNormal2D());
	Will.Move = FVector2D(Local.X, Local.Y);
	Will.bRun = FVector::Dist2D(Here, To) > 1500;
	return false;
}

bool AZwTester::Turn(const FVector& To, FZwWill& Will) const
{
	const AZwHero* Hero = Game->Hero;
	const FRotator View = Hero->GetControlRotation(), Want = (To - Hero->Eye->GetComponentLocation()).Rotation();
	const float Yaw = FRotator::NormalizeAxis(Want.Yaw - View.Yaw), Pitch = FRotator::NormalizeAxis(Want.Pitch - View.Pitch);
	Will.Look.X = FMath::Clamp(Yaw * 0.15f, -4.f, 4.f);
	Will.Look.Y = FMath::Clamp(Pitch * 0.15f, -3.f, 3.f);
	return FMath::Abs(Yaw) < 0.6f && FMath::Abs(Pitch) < 0.8f;
}

bool AZwTester::IsWatched(float From, const AZwPerson* Victim) const
{
	const AZwPerson* Where = Victim ? Victim : Game->Hero;
	return Game->People.ContainsByPredicate([&](const AZwPerson* Who)
	{
		const AZwMind* Mind = Who->IsUp() && Who != Victim ? Cast<AZwMind>(Who->GetController()) : nullptr;
		return Mind && Mind->Sees(Where->Chest(), Where, From);
	});
}

bool AZwTester::IsAlone(float Within, const AZwPerson* With) const
{
	return !Game->People.ContainsByPredicate([&](const AZwPerson* Who)
	{
		if (!Who->IsUp() || FVector::Dist(Who->GetActorLocation(), Game->Hero->GetActorLocation()) > Within) return false;
		// Whoever is walked behind has their back to it.
		if (With && (Who == With || Who->Spec.Id == With->Spec.Guards)) return false;
		FCollisionQueryParams Without(FName(TEXT("ZwAlone")), false, Who);
		Without.AddIgnoredActor(Game->Hero);
		return !GetWorld()->LineTraceTestByChannel(Who->Eyes(), Game->Hero->Chest(), ECC_Visibility, Without);
	});
}

bool AZwTester::IsBarred(const TArray<FVector>& Path, int32 From) const
{
	const AZwHero* Hero = Game->Hero;
	if (Game->bGhost || Hero->Outfit == Game->Mission->Hero.Outfit) return false;
	return Game->People.ContainsByPredicate([&](const AZwPerson* Who)
	{
		if (!Who->IsUp() || !Who->Spec.Knows.Contains(Hero->Outfit)) return false;
		const FVector There = Who->GetActorLocation();
		FVector Here = Hero->GetActorLocation();
		float Far = 0;
		for (int32 i = From; i < Path.Num() && Far < 3000; ++i)
		{
			const FVector Next = FMath::ClosestPointOnSegment(There, Here, Path[i]);
			if (FMath::Abs(Next.Z - There.Z) < 200 && FVector::Dist2D(Next, There) < 700) return true;
			Far += FVector::Dist(Here, Path[i]);
			Here = Path[i];
		}
		return false;
	});
}

bool AZwTester::IsLocked(const TArray<FVector>& Path) const
{
	return Game->Things.ContainsByPredicate([&](const AZwThing* Door)
	{
		if (Door->Spec.Kind != TEXT("door") || Door->bOpen || Door->Spec.Needs.IsNone() || Game->Hero->Has.Contains(Door->Spec.Needs)) return false;
		for (int32 i = 1; i < Path.Num(); ++i) if (FMath::PointDistToSegment(Door->Middle(), Path[i - 1], Path[i]) < 130) return true;
		return false;
	});
}

bool AZwTester::Evade(float DeltaSeconds, FZwWill& Will)
{
	AZwHero* Hero = Game->Hero;
	TArray<const AZwPerson*> Against;
	bool bCalm = true;
	for (const AZwPerson* Who : Game->People)
	{
		const AZwMind* Mind = Who->IsUp() ? Cast<AZwMind>(Who->GetController()) : nullptr;
		if (!Mind) continue;
		const bool bAfter = Mind->Mood == EZwMood::Fight || Mind->Mood == EZwMood::Warn;
		if (bAfter || (Mind->Mood == EZwMood::Search && FVector::Dist(Who->GetActorLocation(), Hero->GetActorLocation()) < 2500) || Mind->Notice > 0.05f) bCalm = false;
		if (bAfter || (Mind->Notice > 0.3f && Game->Judge(Who).Rate > 0)) Against.Add(Who);
	}
	if (Hiding <= 0)
	{
		// Whoever has had to turn back this often goes through with it. Whoever only waits has nothing to go through with.
		const bool bIdle = Game->IsTrapSet() && Plan.Last().StartsWith(TEXT("dead:"));
		// So does whoever is turned back by the same one again and again: that one stands there for good.
		if (!Against.Num() || (!bIdle && (Evaded >= 8 || TurnedBy.FindRef(Against[0]->Spec.Id) >= 3))) return false;
		// Try nearest spots first so the first clear refuge ends the search.
		TArray<TPair<double, const FZwSpot*>> Spots;
		for (const FZwSpot& Spot : Game->Mission->Spots)
		{
			const FZwZone* Zone = Game->ZoneAt(Spot.At);
			const double Far = FVector::Dist(Spot.At, Hero->GetActorLocation());
			if (Far < 500 || (Zone && Zone->Rule != TEXT("public") && !Zone->Allows.Contains(Hero->Outfit))) continue;
			Spots.Emplace(Far, &Spot);
		}
		Spots.Sort([](const auto& A, const auto& B) { return A.Key < B.Key; });
		bool bFound = false;
		for (const auto& [Far, Spot] : Spots)
		{
			const bool bOpen = Against.ContainsByPredicate([&](const AZwPerson* Who)
			{
				FCollisionQueryParams Without(FName(TEXT("ZwHide")), false, Who);
				Without.AddIgnoredActor(Hero);
				return FVector::Dist(Who->GetActorLocation(), Spot->At) < Far * 0.8 || !GetWorld()->LineTraceTestByChannel(Who->Eyes(), Spot->At + FVector(0, 0, 110), ECC_Visibility, Without);
			});
			if (bOpen) continue;
			const TArray<FVector> Path = WayTo(Spot->At);
			if (!Path.Num() || IsLocked(Path)) continue;
			Refuge = Spot->At;
			bFound = true;
			break;
		}
		if (!bFound) return false;
		++Evaded;
		++TurnedBy.FindOrAdd(Against[0]->Spec.Id);
		Hiding = 60;
		PeekIn = 0;
		bBarred = false;
		if (bIdle) Post = Refuge;
		Wanted = bIdle ? Post : Goal;
		Note(FString::Printf(TEXT("gets out of sight of %s: %s"), *Against[0]->Spec.Id.ToString(), *Game->Judge(Against[0]).Why.ToString()));
	}
	Hiding -= DeltaSeconds;
	if (Hero->bDrawn) Will.bWeapon = true;
	if (!Walk(Refuge, 100, Will)) { Will.bRun = true; return true; }
	if (!bCalm && Hiding > 0 && !Against.Num()) return true;
	// Nor does anybody walk straight back into the one they went away from.
	if (Hiding > 0 && !Against.Num())
	{
		if ((PeekIn -= DeltaSeconds) <= 0) { PeekIn = 0.35f; bBarred = IsBarred(WayTo(Wanted)); }
		if (bBarred) return true;
	}
	Hiding = 0;
	// Nobody goes back in clothes that everybody looks for.
	const FName Own = Game->Mission->Hero.Outfit;
	if (Game->IsBurnt(Hero->Outfit) && !Game->IsBurnt(Own)) Plan.AddUnique(TEXT("wears:") + Own.ToString());
	return false;
}

void AZwTester::GoAndUse(AZwThing* Thing, FZwWill& Will)
{
	AZwHero* Hero = Game->Hero;
	if (Hero->Near == Thing)
	{
		if (Hero->Lacks.IsEmpty()) Will.bUse = !Thing->Spec.Illegal || IsAlone(AZwGame::Tampering) || (Waited > 90 && !IsWatched(AZwGame::Tampering)) || Waited > 180;
		else Plan.Add(TEXT("has:") + Thing->Spec.Needs.ToString());
		Waited = Will.bUse ? 0 : Waited + GetWorld()->GetDeltaSeconds();
		return;
	}
	const FVector From = Side ? Thing->Middle() + FRotator(0, Side * 45, 0).Vector() * 130 : Thing->Middle();
	if (Walk(From, 70, Will))
	{
		Turn(Thing->Middle(), Will);
		// Out of reach from here, such as in the middle of a table: from another side then.
		if ((Fumbled += GetWorld()->GetDeltaSeconds()) > 2) { Fumbled = 0; Side = (Side + 1) % 9; Way.Reset(); }
		return;
	}
	// Whoever would see through these clothes is let pass first.
	if (Halted < 180 && IsBarred(Way, At))
	{
		Halted += GetWorld()->GetDeltaSeconds();
		StuckFor = 0;
		Will.Move = FVector2D::ZeroVector;
		Will.bRun = false;
	}
}

void AZwTester::BringDown(AZwPerson* Who, FZwWill& Will)
{
	AZwHero* Hero = Game->Hero;
	const FVector Here = Hero->GetActorLocation(), There = Who->GetActorLocation();
	const float Far = FVector::Dist(Here, There);
	// Whoever is behind a locked door is waited for, and not right in front of it.
	if ((AskIn -= GetWorld()->GetDeltaSeconds()) <= 0) { AskIn = 1; bShut = Who->IsUp() && IsLocked(WayTo(There)); }
	if (bShut)
	{
		bWaits = Far > 1800 || Walk(Game->Mission->Start, 200, Will);
		return;
	}
	// Not before the eyes of others: a careful person goes after them, and waits for a moment alone.
	if (!Game->bGhost && Waited < 300)
	{
		if (WatchedFor.Get() != Who || Hero->Beside == Who || (WatchIn -= GetWorld()->GetDeltaSeconds()) <= 0)
		{
			WatchedFor = Who;
			WatchIn = 0.25f;
			bWatched = IsWatched(2500, Who) || (Waited < 240 && !IsAlone(1500, Who));
		}
		if (bWatched)
		{
			Waited += GetWorld()->GetDeltaSeconds();
			Walk(There, 600, Will);
			return;
		}
	}
	if (!Who->IsUp())
	{
		if (Hero->Beside == Who) Will.bFire = true;
		else Walk(There, 40, Will);
		return;
	}
	const bool bFace = FVector::DotProduct(Who->GetActorForwardVector(), (There - Here).GetSafeNormal2D()) < 0.3f;
	if (Hero->Beside == Who && (!bFace || Far < 90)) { Will.bFire = true; return; }
	Walk(Far > 400 ? There : There - Who->GetActorForwardVector() * 90, 30, Will);
	Will.bRun = Far > 1200;
	if (Far < 200) Turn(There, Will);
}

void AZwTester::Pursue(const FString& Fact, FZwWill& Will)
{
	AZwHero* Hero = Game->Hero;
	FString Kind, Name;
	if (!Fact.Split(TEXT(":"), &Kind, &Name)) Kind = Fact;
	const FName Of(*Name);
	if (Kind == TEXT("left"))
	{
		// The nearest way out, but rather one where these clothes may go.
		AZwThing* Out = nullptr;
		double Best = MAX_dbl;
		for (AZwThing* Thing : Game->Things)
		{
			if (Thing->Spec.Kind != TEXT("exit") || !Thing->Spec.Needs.IsNone()) continue;
			const FZwZone* Zone = Game->ZoneAt(Thing->GetActorLocation());
			const bool bMay = !Zone || Zone->Rule == TEXT("public") || Zone->Allows.Contains(Hero->Outfit);
			const double Far = FVector::Dist(Thing->GetActorLocation(), Hero->GetActorLocation()) + (bMay ? 0 : 1e6);
			if (Far < Best) { Best = Far; Out = Thing; }
		}
		if (Out) GoAndUse(Out, Will);
		Will.bRun = true;
	}
	else if (Kind == TEXT("near"))
	{
		if (const FZwSpot* Spot = Game->Spot(Of)) Walk(Spot->At, 100, Will);
	}
	else if (Kind == TEXT("has") || Kind == TEXT("used"))
	{
		AZwThing* Thing = Game->Thing(Of);
		for (AZwPerson* Who : Game->People) if (Who->IsUp() && Who->Has.Contains(Of)) { BringDown(Who, Will); return; }
		if (Thing) GoAndUse(Thing, Will);
	}
	else if (Kind == TEXT("wears"))
	{
		AZwThing* Near = nullptr;
		for (AZwThing* Thing : Game->Things) if (Thing->Spec.Kind == TEXT("outfit") && Thing->Spec.Does == Of && (!Near || FVector::Dist(Thing->GetActorLocation(), Hero->GetActorLocation()) < FVector::Dist(Near->GetActorLocation(), Hero->GetActorLocation()))) Near = Thing;
		if (Near) { GoAndUse(Near, Will); return; }
		AZwPerson* Best = nullptr;
		for (AZwPerson* Who : Game->People)
		{
			if (Who->Outfit != Of || Who->bStripped || Who->bHidden || Who->Spec.Role == TEXT("target")) continue;
			if (!Who->IsUp()) { Best = Who; break; }
			if (!Best || FVector::Dist(Who->GetActorLocation(), Hero->GetActorLocation()) < FVector::Dist(Best->GetActorLocation(), Hero->GetActorLocation())) Best = Who;
		}
		if (!Best) return;
		if (Best->IsUp()) BringDown(Best, Will);
		else if (Hero->Beside == Best) Will.bTake = true;
		else Walk(Best->GetActorLocation(), 60, Will);
	}
	else if (Kind == TEXT("hid"))
	{
		AZwPerson* Who = Game->Person(Of);
		if (!Who) return;
		if (Who->IsUp()) { BringDown(Who, Will); return; }
		if (Game->Dragged() != Who) { if (Hero->Beside == Who) Will.bDrag = true; else Walk(Who->GetActorLocation(), 60, Will); return; }
		for (AZwThing* Thing : Game->Things) if (Thing->Spec.Kind == TEXT("container") && Thing->Inside < 2) { GoAndUse(Thing, Will); return; }
	}
	else if (Kind == TEXT("dead"))
	{
		AZwPerson* Who = Game->Person(Of);
		if (!Who) return;
		// It is a matter of waiting, and nobody does that beside what they have done.
		const FName Own = Game->Mission->Hero.Outfit;
		if (Game->IsTrapSet() && Game->IsBurnt(Hero->Outfit) && !Game->IsBurnt(Own)) { Plan.Add(TEXT("wears:") + Own.ToString()); return; }
		if (Game->IsTrapSet()) { if (Hero->bDrawn) Will.bWeapon = true; else bWaits = Walk(Post, 200, Will); return; }
		const bool bWire = Hero->Has.ContainsByPredicate([&](FName Item) { const AZwThing* Thing = Game->Thing(Item); return Thing && Thing->Spec.Kind == TEXT("wire"); });
		FZwThingSpec Gun;
		// Where nobody minds, the pistol is tried.
		if (bWire && Who->IsUp() && !Game->bGhost) { BringDown(Who, Will); return; }
		if (!Hero->Pistol(Gun)) { BringDown(Who, Will); return; }
		FHitResult Wall;
		FCollisionQueryParams Without(FName(TEXT("ZwTest")), false, Hero);
		Without.AddIgnoredActor(Who);
		if (FVector::Dist(Who->Chest(), Hero->GetActorLocation()) > 1200 || GetWorld()->LineTraceSingleByChannel(Wall, Hero->Eyes(), Who->Chest(), ECC_Visibility, Without)) { Walk(Who->GetActorLocation(), 200, Will); Will.bRun = true; return; }
		// Nobody aims at what lies at their feet: the eye goes round with every turn.
		if (FVector::Dist2D(Who->Chest(), Hero->GetActorLocation()) < 170) { Turn(Who->Chest(), Will); Will.Move = FVector2D(-1, 0.2f); return; }
		if (!Hero->bDrawn) { Will.bWeapon = true; return; }
		// One shot to the head, when nobody else looks, or at last when there is no such moment.
		Will.bAim = true;
		const FVector Mark = Who->IsUp() ? Who->Eyes() : Who->Chest();
		// The view comes a few frames behind what it follows.
		Turn(Mark + Who->GetVelocity() * GetWorld()->GetDeltaSeconds() * 6.5f, Will);
		Waited += GetWorld()->GetDeltaSeconds();
		const bool bOnMark = FMath::PointDistToLine(Mark, Hero->Eye->GetForwardVector(), Hero->Eye->GetComponentLocation()) < 9;
		if (bOnMark && (Game->bGhost || Hero->Health < 100 || Waited > 60 || !IsWatched())) { Will.bFire = true; Waited = 0; }
		Will.bReload = Hero->Rounds == 0;
	}
}

void AZwTester::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);
	if (!Game) return;
	Alive += DeltaSeconds;
	if (!bEnded) Clock();
	AZwHero* Hero = Game->Hero;
	if (bEnded)
	{
		if ((Since += DeltaSeconds) > 3 && Shots < 1000) { Shots += 1000; Picture(TEXT("after")); }
		if (Since > 4) FPlatformMisc::RequestExit(false);
		return;
	}
	if (!IsValid(Hero)) { Stop(TEXT("the hero is gone")); return; }
	if (bBody)
	{
		// The key that pauses has to end the pause as well.
		if (!bRested && Alive > 3)
		{
			bRested = true;
			Alive = 3;
			UGameplayStatics::SetGamePaused(this, true);
			GetWorld()->GetFirstPlayerController()->InputKey(FInputKeyEventArgs::CreateSimulated(EKeys::P, IE_Pressed, 1));
		}
		if (UGameplayStatics::IsGamePaused(this))
		{
			if (Alive > 5) { UGameplayStatics::SetGamePaused(this, false); Stop(TEXT("the pause did not end")); }
			return;
		}
		Laws.Watch(Game, DeltaSeconds);
		if (Alive > 6) Show(DeltaSeconds);
		return;
	}
	if (bFaces) { if (Alive > 3) Portrait(DeltaSeconds); return; }
	if ((PictureIn -= DeltaSeconds) <= 0) { PictureIn = 10; ++Shots; Picture(TEXT("play")); }
	if (Game->IsOver()) { Stop(Game->End->Text); return; }
	if (!bSurveyed)
	{
		// Ways are worked out after the place is there.
		const UNavigationSystemV1* Ways = UNavigationSystemV1::GetCurrent(GetWorld());
		if (Alive < 2 || (Alive < 90 && Ways && UNavigationSystemV1::IsNavigationBeingBuilt(GetWorld()))) return;
		bSurveyed = true;
		if (FParse::Param(FCommandLine::Get(), TEXT("ZwBreakLaws"))) FZwLaws::Defy(Game);
		Survey();
	}
	Laws.Watch(Game, DeltaSeconds);
	while (Plan.Num() && Game->Holds(Plan.Last()))
	{
		Note(TEXT("done ") + Plan.Last());
		++Shots;
		Picture(*Plan.Last().Replace(TEXT(":"), TEXT("_")));
		Plan.Pop();
		On = 0;
		Evaded = 0;
		TurnedBy.Reset();
		Waited = 0;
		Halted = 0;
		Side = 0;
	}
	// Whoever a trap waits for may have an island to cross.
	if ((On += Hiding > 0 ? 0 : DeltaSeconds) > (Game->IsTrapSet() ? 2400 : 600)) { Stop(TEXT("could not ") + (Plan.Num() ? Plan.Last() : FString())); return; }

	FZwWill Will;
	bWaits = false;
	StuckFor = FVector::Dist(Stuck, Hero->GetActorLocation()) < 60 ? StuckFor + DeltaSeconds : 0;
	if (StuckFor == 0) Stuck = Hero->GetActorLocation();
	if (Plan.Num() && !Evade(DeltaSeconds, Will)) Pursue(Plan.Last(), Will);
	if (Hero->Near && Hero->Near->Spec.Kind == TEXT("door") && !Hero->Near->bOpen && !Will.Move.IsNearlyZero())
	{
		if (Hero->Lacks.IsEmpty()) Will.bUse = true;
		else if (const FString Key = TEXT("has:") + Hero->Near->Spec.Needs.ToString(); Plan.Last() != Key) Plan.Add(Key);
	}
	// Whoever waits is not stuck.
	if (Will.Move.IsNearlyZero()) StuckFor = 0;
	if (StuckFor > 6)
	{
		const FVector Here = Hero->GetActorLocation(), Next = At < Way.Num() ? Way[At] : Goal;
		FHitResult Hit;
		FCollisionQueryParams Without(FName(TEXT("ZwStuck")), false, Hero);
		const bool bHit = GetWorld()->SweepSingleByChannel(Hit, Here, Here + (Next - Here).GetSafeNormal2D() * 40, FQuat::Identity, ECC_Pawn, FCollisionShape::MakeCapsule(33, 80), Without);
		Note(FString::Printf(TEXT("stuck at %s before %s on the way to %s"), *Here.ToCompactString(), bHit ? *GetNameSafe(Hit.GetActor()) : TEXT("nothing"), *Next.ToCompactString()));
		StuckFor = 0;
		Way.Reset();
		Aside = 0.7f;
		AsideTo = FVector2D(FMath::FRandRange(-1.f, 0.2f), FMath::RandBool() ? 1 : -1);
	}
	if ((Aside -= DeltaSeconds) > 0) Will.Move = AsideTo;
	// While there is nothing to do but wait, the clock may run twice as fast.
	GetWorldSettings()->SetTimeDilation(FMath::Clamp(bWaits ? Fast * 2 : Fast, 1.f, 8.f));
	Hero->Obey(Will, DeltaSeconds);
}
#endif
