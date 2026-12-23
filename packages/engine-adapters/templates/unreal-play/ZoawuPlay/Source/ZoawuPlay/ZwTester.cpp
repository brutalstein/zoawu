#include "ZwTester.h"
#include "ZwGame.h"
#include "ZwHero.h"
#include "ZwMind.h"
#include "ZwThing.h"
#include "ZwEar.h"
#include "Camera/CameraActor.h"
#include "Camera/CameraComponent.h"
#include "GameFramework/HUD.h"
#include "GameFramework/PlayerController.h"
#include "GameFramework/WorldSettings.h"
#include "HAL/PlatformMisc.h"
#include "Misc/CommandLine.h"
#include "NavigationPath.h"
#include "NavigationSystem.h"
#include "UnrealClient.h"

AZwTester::AZwTester() { PrimaryActorTick.bCanEverTick = true; }

void AZwTester::Begin(AZwGame* InGame)
{
	Game = InGame;
	Game->Hero->bTester = true;
	Game->bGhost = FParse::Param(FCommandLine::Get(), TEXT("ZwGhost"));
	bFaces = FParse::Param(FCommandLine::Get(), TEXT("ZwFaces"));
	if (bFaces) Game->bGhost = true;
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
	for (const float Ring : { 0.f, 60.f, 110.f, 150.f })
	{
		TArray<FVector> Best;
		double Shortest = MAX_dbl;
		for (int32 i = 0; i < (Ring > 0 ? 8 : 1); ++i)
		{
			const FVector To = Point + FRotator(0, i * 45, 0).RotateVector(FVector(Ring, 0, 0));
			UNavigationPath* Path = UNavigationSystemV1::FindPathToLocationSynchronously(GetWorld(), Here, To);
			if (!Path || !Path->IsValid() || Path->IsPartial() || FVector::Dist2D(Path->PathPoints.Last(), Point) > 170 || Path->GetPathLength() >= Shortest) continue;
			Shortest = Path->GetPathLength();
			Best = Path->PathPoints;
		}
		if (Best.Num()) return Best;
	}
	return {};
}

void AZwTester::Survey()
{
	const auto Reach = [&](const FVector& Point) { return WayTo(Point).Num() > 0; };
	int32 Lost = 0;
	for (const FZwSpot& Spot : Game->Mission->Spots) if (!Reach(Spot.At)) { ++Lost; Note(FString::Printf(TEXT("unreachable spot %s"), *Spot.Id.ToString())); }
	for (const AZwThing* Thing : Game->Things) if (!Thing->IsHidden() && !Reach(Thing->GetActorLocation())) { ++Lost; Note(FString::Printf(TEXT("unreachable thing %s"), *Thing->Spec.Id.ToString())); }
	Note(FString::Printf(TEXT("people=%d of %d spots=%d things=%d lost=%d"), Game->People.Num(), Game->Mission->People.Num(), Game->Mission->Spots.Num(), Game->Things.Num(), Lost));
}

void AZwTester::Portrait(float DeltaSeconds)
{
	const float Before = Since;
	Since += DeltaSeconds;
	if (Sitter < 0 || Since > 2.4f)
	{
		if (++Sitter >= Game->People.Num()) { Stop(TEXT("everybody was looked at")); return; }
		Since = 0;
	}
	AZwPerson* Who = Game->People[Sitter];
	const FVector Face = Who->Eyes(), From = Face + Who->GetActorRotation().RotateVector(FVector(95, 22, 2));
	if (!Lens) Lens = GetWorld()->SpawnActor<ACameraActor>(From, FRotator::ZeroRotator);
	Lens->GetCameraComponent()->SetFieldOfView(28);
	Lens->GetCameraComponent()->bConstrainAspectRatio = false;
	Lens->SetActorLocationAndRotation(From, (Face - FVector(0, 0, 4) - From).Rotation());
	APlayerController* Eye = GetWorld()->GetFirstPlayerController();
	Eye->SetViewTarget(Lens);
	if (Eye->GetHUD()) Eye->GetHUD()->bShowHUD = false;
	// The picture needs a moment to become sharp before anybody speaks.
	const auto Is = [&](float At) { return Before < At && Since >= At; };
	if (Is(1.f)) if (const FZwBark* Line = Who->Spec.Barks.FindByPredicate([](const FZwBark& Each) { return !Each.Voice.IsEmpty(); })) Game->Ear->Speak(Line->Voice, Who);
	if (Is(0.9f) || Is(1.4f) || Is(1.9f)) { ++Shots; Picture(*Who->Spec.Id.ToString()); }
}

void AZwTester::Stop(const FString& Why)
{
	if (bEnded) return;
	bEnded = true;
	Since = 0;
	Note(FString::Printf(TEXT("over won=%d %s"), Game->End && Game->End->bWon, *Why));
	++Shots;
	Picture(TEXT("end"));
}

void AZwTester::Note(const FString& Text) const { UE_LOG(LogTemp, Display, TEXT("ZoawuPlay test %.1f %s"), Alive, *Text); }

void AZwTester::Picture(const TCHAR* Name) const
{
	FString Folder;
	FParse::Value(FCommandLine::Get(), TEXT("ZwShots="), Folder);
	FScreenshotRequest::RequestScreenshot(FPaths::ProjectSavedDir() / TEXT("Play") / Folder / FString::Printf(TEXT("%03d_%s.png"), Shots, Name), true, false);
}

bool AZwTester::Walk(const FVector& To, float Near, FZwWill& Will)
{
	AZwHero* Hero = Game->Hero;
	const FVector Here = Hero->GetActorLocation();
	if (FVector::Dist2D(Here, To) < Near) return true;
	if (!Goal.Equals(To, 120) || At >= Way.Num())
	{
		Goal = To;
		At = 1;
		Way = WayTo(To);
		if (!Way.Num()) Way = { Here, To };
	}
	while (At < Way.Num() && FVector::Dist2D(Here, Way[At]) < 60) ++At;
	if (At >= Way.Num() && Way.Num() && FVector::Dist2D(Way.Last(), To) > Near && FVector::Dist2D(Here, Way.Last()) < 70) return true;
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

bool AZwTester::IsWatched(float From) const
{
	return Game->People.ContainsByPredicate([this, From](const AZwPerson* Who)
	{
		const AZwMind* Mind = Who->IsUp() ? Cast<AZwMind>(Who->GetController()) : nullptr;
		return Mind && Mind->Sees(Game->Hero->Chest(), Game->Hero, From);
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
		// Whoever has had to turn back this often goes through with it.
		if (!Against.Num() || Evaded >= 8) return false;
		double Best = MAX_dbl;
		for (const FZwSpot& Spot : Game->Mission->Spots)
		{
			const FZwZone* Zone = Game->ZoneAt(Spot.At);
			const double Far = FVector::Dist(Spot.At, Hero->GetActorLocation());
			if (Far < 500 || Far >= Best || (Zone && Zone->Rule != TEXT("public") && !Zone->Allows.Contains(Hero->Outfit))) continue;
			const bool bOpen = Against.ContainsByPredicate([&](const AZwPerson* Who)
			{
				FCollisionQueryParams Without(FName(TEXT("ZwHide")), false, Who);
				Without.AddIgnoredActor(Hero);
				return FVector::Dist(Who->GetActorLocation(), Spot.At) < Far * 0.8 || !GetWorld()->LineTraceTestByChannel(Who->Eyes(), Spot.At + FVector(0, 0, 110), ECC_Visibility, Without);
			});
			if (bOpen || !WayTo(Spot.At).Num()) continue;
			Best = Far;
			Refuge = Spot.At;
		}
		if (Best == MAX_dbl) return false;
		++Evaded;
		Hiding = 60;
		Note(FString::Printf(TEXT("gets out of sight of %s: %s"), *Against[0]->Spec.Id.ToString(), *Game->Judge(Against[0]).Why.ToString()));
	}
	Hiding -= DeltaSeconds;
	if (Hero->bDrawn) Will.bWeapon = true;
	if (!Walk(Refuge, 100, Will)) { Will.bRun = true; return true; }
	if (!bCalm && Hiding > 0 && !Against.Num()) return true;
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
		if (Hero->Lacks.IsEmpty()) Will.bUse = !Thing->Spec.Illegal || !IsWatched(AZwGame::Tampering) || Waited > 120;
		else Plan.Add(TEXT("has:") + Thing->Spec.Needs.ToString());
		Waited = Will.bUse ? 0 : Waited + GetWorld()->GetDeltaSeconds();
		return;
	}
	if (Walk(Thing->Middle(), 70, Will)) Turn(Thing->Middle(), Will);
}

void AZwTester::BringDown(AZwPerson* Who, FZwWill& Will)
{
	AZwHero* Hero = Game->Hero;
	const FVector Here = Hero->GetActorLocation(), There = Who->GetActorLocation();
	const float Far = FVector::Dist(Here, There);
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
		if (Game->IsTrapSet()) { if (Hero->bDrawn) Will.bWeapon = true; else bWaits = Walk(Game->Mission->Start, 200, Will); return; }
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
	AZwHero* Hero = Game->Hero;
	if (bEnded)
	{
		if ((Since += DeltaSeconds) > 3 && Shots < 1000) { Shots += 1000; Picture(TEXT("after")); }
		if (Since > 4) FPlatformMisc::RequestExit(false);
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
		Survey();
	}
	while (Plan.Num() && Game->Holds(Plan.Last()))
	{
		Note(TEXT("done ") + Plan.Last());
		++Shots;
		Picture(*Plan.Last().Replace(TEXT(":"), TEXT("_")));
		Plan.Pop();
		On = 0;
	}
	// Whoever a trap waits for may have an island to cross.
	if ((On += DeltaSeconds) > (Game->IsTrapSet() ? 2400 : 600)) { Stop(TEXT("could not ") + (Plan.Num() ? Plan.Last() : FString())); return; }

	FZwWill Will;
	bWaits = false;
	StuckFor = FVector::Dist(Stuck, Hero->GetActorLocation()) < 60 ? StuckFor + DeltaSeconds : 0;
	if (StuckFor == 0) Stuck = Hero->GetActorLocation();
	if (Plan.Num() && !Evade(DeltaSeconds, Will)) Pursue(Plan.Last(), Will);
	if (Hero->Near && Hero->Near->Spec.Kind == TEXT("door") && !Hero->Near->bOpen && !Will.Move.IsNearlyZero())
	{
		if (Hero->Lacks.IsEmpty()) Will.bUse = true;
		else Plan.Add(TEXT("has:") + Hero->Near->Spec.Needs.ToString());
	}
	if (StuckFor > 6 && !Will.Move.IsNearlyZero())
	{
		Note(FString::Printf(TEXT("stuck at %s"), *Hero->GetActorLocation().ToCompactString()));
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
