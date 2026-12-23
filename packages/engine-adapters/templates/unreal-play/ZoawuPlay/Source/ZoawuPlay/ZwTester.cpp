#include "ZwTester.h"
#include "ZwGame.h"
#include "ZwHero.h"
#include "ZwMind.h"
#include "ZwThing.h"
#include "GameFramework/PlayerController.h"
#include "HAL/PlatformMisc.h"
#include "NavigationPath.h"
#include "NavigationSystem.h"
#include "UnrealClient.h"

AZwTester::AZwTester() { PrimaryActorTick.bCanEverTick = true; }

void AZwTester::Begin(AZwGame* InGame)
{
	Game = InGame;
	Game->Hero->bTester = true;
	const UNavigationSystemV1* Ways = UNavigationSystemV1::GetCurrent(GetWorld());
	const auto Reach = [&](const FVector& Point) { UNavigationPath* Path = UNavigationSystemV1::FindPathToLocationSynchronously(GetWorld(), Game->Hero->GetActorLocation(), Point); return Path && Path->IsValid() && !Path->IsPartial(); };
	int32 Lost = 0;
	for (const FZwSpot& Spot : Game->Mission->Spots) if (!Ways || !Reach(Spot.At)) { ++Lost; Note(FString::Printf(TEXT("unreachable spot %s"), *Spot.Id.ToString())); }
	for (const FZwThingSpec& Thing : Game->Mission->Things) if (!Reach(Thing.At)) Note(FString::Printf(TEXT("unreachable thing %s"), *Thing.Id.ToString()));
	Note(FString::Printf(TEXT("people=%d of %d spots=%d lost=%d things=%d"), Game->People.Num(), Game->Mission->People.Num(), Game->Mission->Spots.Num(), Lost, Game->Things.Num()));
}

void AZwTester::Note(const FString& Text) const { UE_LOG(LogTemp, Display, TEXT("ZoawuPlay test %.1f %s"), Alive, *Text); }

void AZwTester::Picture(const TCHAR* Name) const
{
	FScreenshotRequest::RequestScreenshot(FPaths::ProjectSavedDir() / TEXT("Play") / FString::Printf(TEXT("%03d_%s.png"), Shots, Name), true, false);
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
		const UNavigationPath* Path = UNavigationSystemV1::FindPathToLocationSynchronously(GetWorld(), Here, To);
		Way = Path && Path->IsValid() ? Path->PathPoints : TArray<FVector>{ Here, To };
	}
	while (At < Way.Num() && FVector::Dist2D(Here, Way[At]) < 60) ++At;
	const FVector Next = At < Way.Num() ? Way[At] : To;
	const FRotator View = Hero->GetControlRotation();
	const float Turn = FRotator::NormalizeAxis((Next - Here).Rotation().Yaw - View.Yaw);
	Will.Look.X = FMath::Clamp(Turn * 0.12f, -4.f, 4.f);
	Will.Look.Y = FMath::Clamp((FRotator::NormalizeAxis(View.Pitch) + 8) * -0.05f, -1.f, 1.f);
	const FVector Local = FRotator(0, -View.Yaw, 0).RotateVector((Next - Here).GetSafeNormal2D());
	Will.Move = FVector2D(Local.X, Local.Y);
	return false;
}

void AZwTester::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);
	if (!Game) return;
	Alive += DeltaSeconds;
	AZwHero* Hero = Game->Hero;
	if ((PictureIn -= DeltaSeconds) <= 0) { PictureIn = 12; ++Shots; Picture(TEXT("play")); }
	if (Game->IsOver() || Alive > 900)
	{
		if (!bEnded)
		{
			bEnded = true;
			Since = 0;
			Note(Game->IsOver() ? FString::Printf(TEXT("over won=%d %s"), Game->End->bWon, *Game->End->Text) : TEXT("over won=0 out of time"));
			++Shots;
			Picture(TEXT("end"));
		}
		else if ((Since += DeltaSeconds) > 4) FPlatformMisc::RequestExit(false);
		return;
	}
	FZwWill Will;
	StuckFor = FVector::Dist(Stuck, Hero->GetActorLocation()) < 60 ? StuckFor + DeltaSeconds : 0;
	if (StuckFor == 0) Stuck = Hero->GetActorLocation();

	AZwPerson* Target = nullptr;
	for (AZwPerson* Who : Game->People) if (Who->Spec.Role == TEXT("target") && Who->IsUp()) { Target = Who; break; }
	if (Target)
	{
		// The plainest way there is: up to the target, and from behind.
		const FVector Back = Target->GetActorLocation() - Target->GetActorForwardVector() * 90;
		if (Hero->Beside == Target) { Will.bFire = true; Note(TEXT("strikes")); }
		else Walk(FVector::Dist(Hero->GetActorLocation(), Target->GetActorLocation()) > 500 ? Target->GetActorLocation() : Back, 40, Will);
		Will.bRun = FVector::Dist(Hero->GetActorLocation(), Target->GetActorLocation()) > 1500;
	}
	else
	{
		const AZwThing* Out = nullptr;
		for (const AZwThing* Thing : Game->Things)
		{
			if (Thing->Spec.Kind == TEXT("exit") && Thing->Spec.Needs.IsNone() && (!Out || FVector::Dist(Thing->GetActorLocation(), Hero->GetActorLocation()) < FVector::Dist(Out->GetActorLocation(), Hero->GetActorLocation()))) Out = Thing;
		}
		if (Out)
		{
			Walk(Out->GetActorLocation(), 90, Will);
			Will.bRun = true;
			if (Hero->Near && Hero->Near->Spec.Kind == TEXT("exit")) Will.bUse = true;
		}
	}
	if (Hero->Near && Hero->Near->Spec.Kind == TEXT("door") && !Hero->Near->bOpen) Will.bUse = true;
	if (StuckFor > 6)
	{
		Note(FString::Printf(TEXT("stuck at %s"), *Hero->GetActorLocation().ToCompactString()));
		StuckFor = 0;
		Way.Reset();
		Will.Move = FVector2D(FMath::FRandRange(-1.f, 1.f), 1);
	}
	Hero->Obey(Will, DeltaSeconds);
}
