#include "ZwGame.h"
#include "ZwAnim.h"
#include "ZwEar.h"
#include "ZwHero.h"
#include "ZwHud.h"
#include "ZwMind.h"
#include "ZwTrail.h"
#include "ZwPerson.h"
#include "ZwTester.h"
#include "ZwThing.h"
#include "Components/AudioComponent.h"
#include "Components/CapsuleComponent.h"
#include "Components/InstancedStaticMeshComponent.h"
#include "Components/SkeletalMeshComponent.h"
#include "Engine/Engine.h"
#include "Engine/SkeletalMesh.h"
#include "Engine/World.h"
#include "EngineUtils.h"
#include "Engine/PointLight.h"
#include "Engine/StaticMesh.h"
#include "Engine/StaticMeshActor.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "GameFramework/PlayerController.h"
#include "Kismet/GameplayStatics.h"
#include "Misc/CommandLine.h"
#include "Misc/Paths.h"
#include "PhysicsEngine/BodySetup.h"
#include "NavigationSystem.h"
#include "Sound/SoundBase.h"
#include "UObject/UObjectIterator.h"

AZwGame::AZwGame()
{
	PrimaryActorTick.bCanEverTick = true;
	DefaultPawnClass = AZwHero::StaticClass();
	HUDClass = AZwHud::StaticClass();
	Ear = CreateDefaultSubobject<UZwEar>(TEXT("Ear"));
}

void AZwGame::InitGame(const FString& MapName, const FString& Options, FString& Problem)
{
	Super::InitGame(MapName, Options, Problem);
	if (GEngine) GEngine->Exec(GetWorld(), TEXT("DisableAllScreenMessages")); // hints of the engine for its makers
	FString Name = MapName;
	Name.RemoveFromStart(GetWorld()->StreamingLevelsPrefix);
	const FString File = FPaths::ProjectContentDir() / TEXT("Zoawu/Play") / Name + TEXT(".json");
	FString Reason;
	Mission = FZwMission::Read(File, Reason);
	if (!Mission) UE_LOG(LogTemp, Error, TEXT("Zoawu: %s"), *Reason);
	Clips = NewObject<UZwClips>(this);
	if (Mission) Clips->Load(Mission->Moves);
}

AActor* AZwGame::ChoosePlayerStart_Implementation(AController* Player)
{
	return Mission ? static_cast<AActor*>(this) : Super::ChoosePlayerStart_Implementation(Player);
}

APawn* AZwGame::SpawnDefaultPawnFor_Implementation(AController* NewPlayer, AActor* StartSpot)
{
	if (!Mission) return Super::SpawnDefaultPawnFor_Implementation(NewPlayer, StartSpot);
	FActorSpawnParameters How;
	How.SpawnCollisionHandlingOverride = ESpawnActorCollisionHandlingMethod::AdjustIfPossibleButAlwaysSpawn;
	AZwHero* Pawn = GetWorld()->SpawnActor<AZwHero>(AZwHero::StaticClass(), Mission->Start + FVector(0, 0, 95), FRotator(0, Mission->StartYaw, 0), How);
	if (!Pawn) return nullptr;
	Hero = Pawn;
	FZwPersonSpec Who = Mission->Hero;
	if (const FZwOutfit* Look = OutfitOf(Who.Outfit))
	{
		if (!Look->HeroBody.IsEmpty()) Who.Body = Look->HeroBody;
		Who.Dress = Look->HeroDress;
	}
	for (const FName Item : Mission->StartWith)
	{
		const FZwThingSpec* Found = Mission->Things.FindByPredicate([Item](const FZwThingSpec& Each) { return Each.Id == Item; });
		if (Found && Found->Kind == TEXT("coin"))
		{
			for (int32 i = 0; i < FMath::Max(1, Found->Count); ++i) Who.Carries.Add(TEXT("coin"));
		}
		else Who.Carries.Add(Item);
	}
	Hero->Become(this, Who);
	NewPlayer->SetControlRotation(FRotator(-8, Mission->StartYaw, 0));
	return Hero;
}

namespace
{
	/**
	 * Whatever sways has its shadow drawn anew for every picture. On an island full of leaves that was two thirds of all
	 * work of the graphics card. So that a plant stands still where its sway is too small to be seen, by its height.
	 */
	void Calm(UWorld* World)
	{
		float Heights = 6;
		FParse::Value(FCommandLine::Get(), TEXT("ZwSway="), Heights);
		for (TObjectIterator<UInstancedStaticMeshComponent> Plants; Plants; ++Plants)
		{
			if (Plants->GetWorld() != World || !Plants->GetStaticMesh() || Plants->WorldPositionOffsetDisableDistance > 0) continue;
			const float Tall = Plants->GetStaticMesh()->GetBounds().BoxExtent.Z * 2;
			// Nobody sees the shadow of low grass move.
			if (Tall < 120) { Plants->ShadowCacheInvalidationBehavior = EShadowCacheInvalidationBehavior::Rigid; Plants->MarkRenderStateDirty(); }
			Plants->SetWorldPositionOffsetDisableDistance(FMath::RoundToInt32(FMath::Clamp(Tall * Heights, 1200.f, 4500.f)));
		}
	}
}

void AZwGame::EndPlay(const EEndPlayReason::Type Reason)
{
	AZwTrail::Wild(GetWorld(), 1.f);
	Super::EndPlay(Reason);
}

void AZwGame::StartPlay()
{
	Super::StartPlay();
	Calm(GetWorld());
	Began = GetWorld()->GetTimeSeconds();
	// Said in every mission: what the one before it set would stay.
	AZwTrail::Wild(GetWorld(), Mission && Mission->Paths.Num() ? 2.5f : 1.f);
	if (!Mission) return;
	for (const FZwPath& Path : Mission->Paths) if (AZwTrail* Trail = GetWorld()->SpawnActor<AZwTrail>()) Trail->Lie(Path);
	for (const FZwThingSpec& Spec : Mission->Things)
	{
		AZwThing* Thing = GetWorld()->SpawnActor<AZwThing>();
		if (!Thing) continue;
		Thing->Become(this, Spec);
		// What the hero has from the start lies nowhere.
		if (Mission->StartWith.Contains(Spec.Id)) { Thing->bUsed = true; Thing->SetActorHiddenInGame(true); Fact(TEXT("has"), Spec.Id); }
		Things.Add(Thing);
	}
	FActorSpawnParameters How;
	How.SpawnCollisionHandlingOverride = ESpawnActorCollisionHandlingMethod::AdjustIfPossibleButAlwaysSpawn;
	for (const FZwPersonSpec& Spec : Mission->People)
	{
		// What somebody carries is found with them.
		for (const FName Item : Spec.Carries) if (AZwThing* Kept = Thing(Item)) { Kept->bUsed = true; Kept->SetActorHiddenInGame(true); }
		const FZwSpot* First = Spec.Route.Num() ? Spot(Spec.Route[0].Spot) : nullptr;
		FVector At = First ? First->At : Mission->Start;
		if (!Spec.Guards.IsNone())
		{
			const AZwPerson* Charge = Person(Spec.Guards);
			FVector Feet = At;
			bool bHasCharge = false;
			if (Charge)
			{
				Feet = Charge->GetActorLocation() - FVector(0, 0, Charge->GetCapsuleComponent()->GetScaledCapsuleHalfHeight());
				bHasCharge = true;
			}
			else if (const FZwPersonSpec* ChargeSpec = Mission->People.FindByPredicate([Id = Spec.Guards](const FZwPersonSpec& Each) { return Each.Id == Id; }))
			{
				if (const FZwSpot* ChargeSpot = ChargeSpec->Route.Num() ? Spot(ChargeSpec->Route[0].Spot) : nullptr) { Feet = ChargeSpot->At; bHasCharge = true; }
			}
			if (bHasCharge)
			{
				At = Feet - FVector(150, FMath::FRandRange(-120.f, 120.f), 0);
				// Put bodyguards on walkable ground beside their charge, never off a ledge or on a steep slope.
				const UNavigationSystemV1* Ground = UNavigationSystemV1::GetCurrent(GetWorld());
				FNavLocation Start, Floor;
				if (Ground && Ground->ProjectPointToNavigation(Feet, Start, FVector(150, 150, 120)))
				{
					FVector Hit;
					if (UNavigationSystemV1::NavigationRaycast(GetWorld(), Start.Location, At, Hit)) At = Hit;
					At = Ground->ProjectPointToNavigation(At, Floor, FVector(100, 100, 120)) ? Floor.Location : Start.Location;
				}
				else if (Ground && Ground->ProjectPointToNavigation(At, Floor, FVector(150, 150, 120))) At = Floor.Location;
				else
				{
					FHitResult Hit;
					if (GetWorld()->LineTraceSingleByChannel(Hit, At + FVector(0, 0, 120), At - FVector(0, 0, 120), ECC_Pawn, FCollisionQueryParams(FName(TEXT("ZwGuard")), false, Charge)) && !Hit.bStartPenetrating && Hit.ImpactNormal.Z > 0.75f) At = Hit.ImpactPoint;
					else At = Feet;
				}
			}
		}
		AZwPerson* Who = GetWorld()->SpawnActor<AZwPerson>(AZwPerson::StaticClass(), At + FVector(0, 0, 95), FRotator(0, First ? First->Yaw : 0, 0), How);
		if (!Who) continue;
		Who->Become(this, Spec);
		People.Add(Who);
		AZwMind* Mind = GetWorld()->SpawnActor<AZwMind>();
		if (Mind)
		{
			Mind->Possess(Who);
			Mind->Begin(this);
		}
	}
	Ear->Begin(Mission);
#if !UE_BUILD_SHIPPING
	if (IsValid(Hero) && FParse::Param(FCommandLine::Get(), TEXT("ZwTest"))) if (AZwTester* Tester = GetWorld()->SpawnActor<AZwTester>()) Tester->Begin(this);
#endif
	Tell(Mission->Briefing);
}

// ---------------------------------------------------------------- what there is

const FZwOutfit* AZwGame::OutfitOf(FName Id) const { return Mission->Outfits.FindByPredicate([Id](const FZwOutfit& Each) { return Each.Id == Id; }); }
const FZwSpot* AZwGame::Spot(FName Id) const { return Mission->Spots.FindByPredicate([Id](const FZwSpot& Each) { return Each.Id == Id; }); }
USkeletalMesh* AZwGame::PistolMesh() const { return Mission->Pistol.IsEmpty() ? nullptr : LoadObject<USkeletalMesh>(nullptr, *Mission->Pistol); }

const FZwZone* AZwGame::ZoneAt(const FVector& Point) const
{
	// The smallest one counts: a safe in a villa on an island.
	const FZwZone* Best = nullptr;
	for (const FZwZone& Zone : Mission->Zones)
	{
		if (Zone.Holds(Point) && (!Best || Zone.Size.X * Zone.Size.Y < Best->Size.X * Best->Size.Y)) Best = &Zone;
	}
	return Best;
}

AZwPerson* AZwGame::Person(FName Id) const
{
	for (AZwPerson* Who : People) if (Who->Spec.Id == Id) return Who;
	return nullptr;
}

AZwPerson* AZwGame::PersonOf(const AActor* Actor) const
{
	for (const AActor* At = Actor; At; At = At->GetOwner()) if (const AZwPerson* Who = Cast<AZwPerson>(At)) return const_cast<AZwPerson*>(Who);
	return nullptr;
}

AZwThing* AZwGame::Thing(FName Id) const
{
	for (AZwThing* Each : Things) if (Each->Spec.Id == Id) return Each;
	return nullptr;
}

FString AZwGame::NameOf(FName Id) const
{
	if (const AZwThing* Found = Thing(Id)) return Found->Spec.Name;
	if (const AZwPerson* Who = Person(Id)) return Who->Spec.Name;
	if (const FZwOutfit* Look = OutfitOf(Id)) return Look->Name;
	return Id.ToString();
}

const TArray<AZwPerson*> AZwGame::Fallen() const
{
	TArray<AZwPerson*> Found;
	for (AZwPerson* Who : People) if (!Who->IsUp()) Found.Add(Who);
	return Found;
}

AZwPerson* AZwGame::NearestUp(const FVector& At, float Within) const
{
	for (AZwPerson* Who : People) if (Who->IsUp() && FVector::DistSquared2D(Who->GetActorLocation(), At) < Within * Within && FMath::Abs(Who->GetActorLocation().Z - At.Z) < 200) return Who;
	return nullptr;
}

bool AZwGame::AnybodyNear(const FVector& At, float Within) const
{
	return NearestUp(At, Within) || (IsValid(Hero) && FVector::DistSquared2D(Hero->GetActorLocation(), At) < Within * Within && FMath::Abs(Hero->GetActorLocation().Z - At.Z) < 200);
}

bool AZwGame::WayStart(FVector& Out) const
{
	if (bHasStart) { Out = StartWay; return true; }
	const UNavigationSystemV1* Ways = UNavigationSystemV1::GetCurrent(GetWorld());
	FNavLocation Start;
	if (!Mission || !Ways || !Ways->ProjectPointToNavigation(Mission->Start, Start, FVector(200, 200, 300))) return false;
	Out = Start.Location;
	// Wait until the ways finish building before keeping the projection for good.
	if (!UNavigationSystemV1::IsNavigationBeingBuilt(GetWorld())) { StartWay = Out; bHasStart = true; }
	return true;
}

// ---------------------------------------------------------------- what is allowed

FZwVerdict AZwGame::Judge(const AZwPerson* Eye) const
{
	if (bGhost || !IsValid(Hero) || Hero->bHidden) return {};
	const FName Wears = Hero->Outfit;
	const double Now = GetWorld()->GetTimeSeconds();
	if (Dragged()) return { TEXT("body"), 3 };
	if (Now < GuiltyUntil || (Now < TampersUntil && FVector::Dist(Eye->GetActorLocation(), Hero->GetActorLocation()) < Tampering)) return { TEXT("crime"), 2.5f };
	const bool bHidesWeapon = !Hero->bDrawn;
	const FZwZone* Zone = ZoneAt(Hero->GetActorLocation());
	const FZwPersonSpec* Fellow = Mission->People.FindByPredicate([Wears](const FZwPersonSpec& Each) { return Each.Outfit == Wears && Each.Armed; });
	if (Hero->bAims || (!bHidesWeapon && !Fellow)) return { TEXT("weapon"), 1.6f };
	if (Burnt.Contains(Wears)) return { TEXT("hunted"), IsHunted() ? 1.8f : 0.9f };
	if (!Hero->Blend.IsNone()) return {};
	const float Far = FVector::Dist(Eye->GetActorLocation(), Hero->GetActorLocation());
	// The hero's own clothes are nobody else's: there is nothing to see through.
	if (Wears != Mission->Hero.Outfit && Eye->Spec.Knows.Contains(Wears) && Far < 1300) return { TEXT("disguise"), 0.5f };
	if (Zone && Zone->Rule != TEXT("public") && !Zone->Allows.Contains(Wears))
	{
		// Guests do not know who may be where.
		if (Eye->Spec.Role == TEXT("guest")) return {};
		return Zone->Rule == TEXT("hostile") ? FZwVerdict{ TEXT("hostile"), 1.4f } : FZwVerdict{ TEXT("private"), 0.7f };
	}
	return {};
}

void AZwGame::Crime(AZwPerson* Who, float Seconds, float Reach)
{
	double& Until = Reach > Tampering ? GuiltyUntil : TampersUntil;
	if (Who == Hero) Until = FMath::Max(Until, GetWorld()->GetTimeSeconds() + Seconds);
}

void AZwGame::Seen(AZwMind* By, FName Why) { Seen(Cast<AZwPerson>(By->GetPawn()), Why); }

void AZwGame::Seen(AZwPerson* By, FName Why)
{
	if (!IsValid(Hero)) return;
	if (!Burnt.Contains(Hero->Outfit)) { ++Spotted; UE_LOG(LogTemp, Display, TEXT("ZoawuPlay %s sees through the hero: %s"), By ? *By->Spec.Id.ToString() : TEXT("somebody"), *Why.ToString()); Tell(TEXT("Your disguise is compromised")); Sound(TEXT("spotted"), Hero->GetActorLocation()); }
	Burnt.Add(Hero->Outfit);
	Hunted = 40;
	CallGuards(Hero->GetActorLocation());
}

void AZwGame::CallGuards(const FVector& At)
{
	for (AZwPerson* Who : People)
	{
		if (!Who->IsUp() || Who->Spec.Role != TEXT("guard") || FVector::Dist(Who->GetActorLocation(), At) > 6000) continue;
		AZwMind* Mind = Cast<AZwMind>(Who->GetController());
		if (!Mind) continue;
		if (IsValid(Hero) && Hunted > 0 && Burnt.Contains(Hero->Outfit) && FVector::Dist(Who->GetActorLocation(), At) < 2500) Mind->Alarm(At);
		else Mind->HearNoise(At, TEXT("shot"), Hero);
	}
}

void AZwGame::BodyFound(AZwPerson* Body, AZwPerson* By)
{
	if (Body->bByAccident) { By->Bark(TEXT("accident")); return; }
	++Bodies;
	By->Bark(TEXT("body"));
	if (Body->bStripped) Burnt.Add(Body->Outfit);
	CallGuards(Body->GetActorLocation());
	Tell(TEXT("A body was found"));
}

void AZwGame::Revive(AZwPerson* Body)
{
	// Whoever stands is held by nobody.
	if (InHand == Body) Drag(nullptr);
	Body->WakeUp();
	if (AZwMind* Mind = Cast<AZwMind>(Body->GetController())) Mind->CameBack();
	if (!Body->bStripped) return;
	Burnt.Add(Body->Outfit);
	UE_LOG(LogTemp, Display, TEXT("ZoawuPlay %s tells who took %s"), *Body->Spec.Id.ToString(), *Body->Outfit.ToString());
}

FVector AZwGame::Refuge(const AZwPerson* From) const
{
	// Away from the hero, at a spot that people know.
	FVector Best = From->GetActorLocation();
	if (!IsValid(Hero)) return Best;
	float Most = -1e30f;
	for (const FZwSpot& Each : Mission->Spots)
	{
		// One to a place: whoever runs to where somebody else runs ends up inside them.
		if (People.ContainsByPredicate([&](const AZwPerson* Who)
		{
			const AZwMind* Mind = Who != From && Who->IsUp() ? Cast<AZwMind>(Who->GetController()) : nullptr;
			return Mind && Mind->RunsTo(Each.At);
		})) continue;
		const float Score = FVector::Dist(Each.At, Hero->GetActorLocation()) - 0.6f * FVector::Dist(Each.At, From->GetActorLocation()) + FMath::FRand() * 600;
		if (Score > Most) { Most = Score; Best = Each.At; }
	}
	return Best;
}

// ---------------------------------------------------------------- what happens

void AZwGame::Noise(const FVector& At, float Radius, FName What, AZwPerson* By)
{
	// Walls and floors take most of a small noise. What is heard over half an island goes through a house.
	const bool bLoud = Radius > 3000;
	FCollisionQueryParams Without(FName(TEXT("ZwHear")), false, By);
	if (By && By->Skin) Without.AddIgnoredActor(By->Skin);
	for (AZwPerson* Who : People)
	{
		if (!Who->IsUp()) continue;
		const float Far = FVector::Dist(Who->GetActorLocation(), At);
		if (Far >= Radius) continue;
		if (!bLoud && Far > Radius * 0.35f)
		{
			FCollisionQueryParams Between = Without;
			Between.AddIgnoredActor(Who);
			if (Who->Skin) Between.AddIgnoredActor(Who->Skin);
			if (GetWorld()->LineTraceTestByChannel(At + FVector(0, 0, 40), Who->Chest(), ECC_Visibility, Between)) continue;
		}
		if (AZwMind* Mind = Cast<AZwMind>(Who->GetController())) Mind->HearNoise(At, What, By);
	}
}

void AZwGame::Sound(FName Name, const FVector& At, const FString& Own)
{
	if (!Ear->PlayFile(Own, Name, At)) Ear->Play(Name, At);
}

void AZwGame::WasHurt(AZwPerson* Who, AZwPerson* By)
{
	if (!IsValid(Hero) || Who == Hero || By != Hero || !Who->IsUp()) return;
	Crime(Hero, 3);
	Seen(Who, TEXT("crime"));
	if (AZwMind* Mind = Cast<AZwMind>(Who->GetController())) Mind->Alarm(Hero->GetActorLocation());
}

void AZwGame::WentDown(AZwPerson* Who)
{
	if (Who == Hero) { Finish(false, TEXT("You were killed")); return; }
	if (AZwMind* Mind = Cast<AZwMind>(Who->GetController())) Mind->WentDown();
	for (const FName Item : Who->Has)
	{
		AZwThing* Kept = Thing(Item);
		if (!Kept) continue;
		// On a floor that can be walked to: a mission may hang on it.
		const FVector Feet = Who->GetActorLocation() - FVector(0, 0, Who->GetCapsuleComponent()->GetScaledCapsuleHalfHeight());
		Kept->bUsed = false;
		Kept->SetActorHiddenInGame(false);
		Kept->SetActorLocation(Who->WayNear(Feet + FVector(FMath::FRandRange(-50.f, 50.f), FMath::FRandRange(-50.f, 50.f), 0)));
	}
	Who->Has.Reset();
	if (!Who->bDead) return;
	++Killed;
	if (Who->Spec.Role != TEXT("target")) ++Innocent;
	Fact(TEXT("dead"), Who->Spec.Id);
}

void AZwGame::CameTo(AZwPerson* Who, FName At)
{
	if (Who->Spec.Role == TEXT("target")) UE_LOG(LogTemp, Verbose, TEXT("ZoawuPlay %s comes to %s"), *Who->Spec.Id.ToString(), *At.ToString());
	for (int32 i = Armed.Num() - 1; i >= 0; --i)
	{
		AZwThing* Trap = Armed[i].Get();
		if (!Trap) { Armed.RemoveAt(i); continue; }
		if (Trap->Spec.Spot != At || Who->Spec.Role != TEXT("target")) continue;
		Armed.RemoveAt(i);
		++Falling;
		TWeakObjectPtr<AZwPerson> Victim = Who;
		TWeakObjectPtr<AZwThing> TrapRef = Trap;
		const FName Does = Trap->Spec.Does;
		const FString Own = Trap->Spec.WorkSound;
		const FVector Where = Trap->GetActorLocation();
		const FZwSpot* TrapSpot = Spot(At);
		const FVector SpotAt = TrapSpot ? TrapSpot->At : Where;
		const float TrapReach = FMath::Max(Trap->Spec.Reach, 350.f);
		FTimerHandle Later;
		// The glass has to be drunk, the button pushed.
		GetWorldTimerManager().SetTimer(Later, FTimerDelegate::CreateWeakLambda(this, [this, Victim, TrapRef, Does, Where, SpotAt, TrapReach, Own]
		{
			--Falling;
			const bool bAway = Does != TEXT("poison") && (!Victim.IsValid() || FVector::Dist(Victim->GetActorLocation(), SpotAt) > TrapReach);
			if (!Victim.IsValid() || !Victim->IsUp() || bAway)
			{
				if (TrapRef.IsValid() && Victim.IsValid() && !Victim->bDead) Armed.Add(TrapRef.Get());
				return;
			}
			if (const float Down = Does == TEXT("crush") ? Drop(Victim->Eyes()) : 0; Down > 0)
			{
				// They are hit when it gets there.
				++Falling;
				const FVector DropAt = Victim->GetActorLocation();
				FTimerHandle Hits;
				GetWorldTimerManager().SetTimer(Hits, FTimerDelegate::CreateWeakLambda(this, [this, Victim, Does, DropAt, Own]
				{
					--Falling;
					if (!Victim.IsValid() || !Victim->IsUp() || FVector::Dist2D(Victim->GetActorLocation(), DropAt) > 250.f) return;
					Sound(Does, Victim->GetActorLocation(), Own);
					Victim->Fall(true, true, FVector(0, 0, -400), NAME_None);
				}), Down, false);
				return;
			}
			Sound(Does, Where, Own);
			const FVector Push = Does == TEXT("blast") ? FVector(0, 0, 700) : Does == TEXT("shock") ? FVector(0, 0, 120) : Does == TEXT("crush") ? FVector(0, 0, -400) : FVector::ZeroVector;
			Victim->Fall(true, true, Push, NAME_None);
		}), Does == TEXT("poison") ? 7.f : 2.5f, false);
	}
}

float AZwGame::Drop(const FVector& Head) const
{
	UStaticMeshComponent* Above = nullptr;
	float Near = 220;
	for (TActorIterator<AStaticMeshActor> It(GetWorld()); It; ++It)
	{
		UStaticMeshComponent* Each = It->GetStaticMeshComponent();
		const UBodySetup* Hard = Each->GetStaticMesh() ? Each->GetStaticMesh()->GetBodySetup() : nullptr;
		const FBoxSphereBounds Size = Each->Bounds;
		const float Foot = Size.Origin.Z - Size.BoxExtent.Z, Far = FVector::Dist2D(Size.Origin, Head);
		if (!Hard || !Hard->AggGeom.GetElementCount() || Each->Mobility != EComponentMobility::Movable || Far > Near || Foot < Head.Z + 10 || Foot > Head.Z + 500 || Size.BoxExtent.GetMax() > 200) continue;
		// It hangs from something, and nothing is between it and the head.
		const FCollisionQueryParams Without(FName(TEXT("ZwDrop")), false, *It);
		if (!GetWorld()->LineTraceTestByChannel(Size.Origin, Size.Origin + FVector(0, 0, Size.BoxExtent.Z + 60), ECC_Visibility, Without) || GetWorld()->LineTraceTestByChannel(FVector(Size.Origin.X, Size.Origin.Y, Foot), Head + FVector(0, 0, 25), ECC_Visibility, Without)) continue;
		Near = Far;
		Above = Each;
	}
	if (!Above) return 0;
	for (TActorIterator<APointLight> It(GetWorld()); It; ++It) if (FVector::Dist(It->GetActorLocation(), Above->Bounds.Origin) < Above->Bounds.SphereRadius + 40) It->SetEnabled(false);
	const FVector Way = Head - Above->Bounds.Origin;
	const float Seconds = FMath::Sqrt(2 * FMath::Max(-Way.Z - Above->Bounds.BoxExtent.Z, 5.f) / FMath::Max(-GetWorld()->GetGravityZ(), 1.f));
	Above->SetCollisionProfileName(TEXT("PhysicsActor"));
	Above->SetUseCCD(true);
	Above->SetSimulatePhysics(true);
	Above->SetPhysicsLinearVelocity(FVector(Way.X, Way.Y, 0) / FMath::Max(Seconds, 0.2f));
	UE_LOG(LogTemp, Display, TEXT("ZoawuPlay %s comes down in %.2f"), *Above->GetStaticMesh()->GetName(), Seconds);
	return Seconds;
}

bool AZwGame::MayShoot() const
{
	return !People.ContainsByPredicate([Now = GetWorld()->GetTimeSeconds()](const AZwPerson* Who) { return Now - Who->LastShot >= 0 && Now - Who->LastShot < 0.4; });
}

void AZwGame::Arm(AZwThing* Trap)
{
	Armed.Add(Trap);
	// Whoever is there already does not have to come again.
	for (AZwPerson* Who : People)
	{
		const AZwMind* Mind = Who->IsUp() ? Cast<AZwMind>(Who->GetController()) : nullptr;
		if (Mind && Mind->Mood == EZwMood::Routine && Mind->AtSpot == Trap->Spec.Spot) CameTo(Who, Mind->AtSpot);
	}
}

void AZwGame::Forget(AZwPerson* Who)
{
	People.Remove(Who);
	if (Hero.Get() == Who) { Hero = nullptr; InHand = nullptr; return; }
	if (IsValid(Hero) && Hero->Beside == Who) Hero->Beside = nullptr;
	if (InHand == Who) Drag(nullptr);
}

AZwPerson* AZwGame::Dragged() const { return IsValid(InHand) ? InHand.Get() : nullptr; }

void AZwGame::Drag(AZwPerson* Body)
{
	InHand = Body;
	if (IsValid(Hero)) Hero->Do(Body ? FName(TEXT("drag")) : NAME_None);
}

void AZwGame::HideHero(AZwThing* In)
{
	if (!IsValid(Hero)) return;
	if (In)
	{
		for (AZwPerson* Who : People) if (const AZwMind* Mind = Who->IsUp() ? Cast<AZwMind>(Who->GetController()) : nullptr; Mind && (Mind->Mood == EZwMood::Fight || Mind->Mood == EZwMood::Warn) && Mind->Sees(Hero->Chest(), Hero, 3000)) { Tell(TEXT("Not while they see you")); return; }
		Hero->Blend = NAME_None;
	}
	Hero->HiddenIn = In;
	Hero->bHidden = In != nullptr;
	Hero->SetActorHiddenInGame(Hero->bHidden);
	if (IsValid(Hero->Skin)) Hero->Skin->SetActorHiddenInGame(Hero->bHidden);
	Hero->GetCapsuleComponent()->SetCollisionEnabled(In ? ECollisionEnabled::NoCollision : ECollisionEnabled::QueryAndPhysics);
	Hero->GetCharacterMovement()->SetMovementMode(In ? MOVE_None : MOVE_Walking);
	if (In) Hero->Draw(false);
}

void AZwGame::LeaveClothes()
{
	// What the hero takes off lies there, to be put on again.
	if (!IsValid(Hero)) return;
	const FZwOutfit* Old = OutfitOf(Hero->Outfit);
	const FVector At = Hero->GetActorLocation() - FVector(0, 0, Hero->GetCapsuleComponent()->GetScaledCapsuleHalfHeight());
	const auto IsClothes = [](const AZwThing* Each) { return Each->Spec.Kind == TEXT("outfit"); };
	if (!Old || Things.ContainsByPredicate([&](const AZwThing* Each) { return IsClothes(Each) && Each->Spec.Does == Old->Id && FVector::Dist(Each->GetActorLocation(), At) < 400; })) return;
	FZwThingSpec Left;
	if (const TObjectPtr<AZwThing>* Like = Things.FindByPredicate(IsClothes)) { Left.Mesh = (*Like)->Spec.Mesh; Left.Scale = (*Like)->Spec.Scale; }
	Left.Id = FName(*FString::Printf(TEXT("left-%s-%d"), *Old->Id.ToString(), Things.Num()));
	Left.Name = Old->Name;
	Left.Kind = TEXT("outfit");
	Left.Does = Old->Id;
	Left.At = At;
	AZwThing* Thing = GetWorld()->SpawnActor<AZwThing>();
	if (!Thing) return;
	Thing->Become(this, Left);
	Things.Add(Thing);
}

void AZwGame::Dress(FName Outfit, AZwPerson* From)
{
	const FZwOutfit* Look = OutfitOf(Outfit);
	if (!Look || !IsValid(Hero)) return;
	Hero->Draw(false);
	LeaveClothes();
	Hero->Outfit = Outfit;
	Hero->Wear(Look->HeroBody.IsEmpty() ? Hero->Spec.Body : Look->HeroBody, Look->HeroDress.Pieces.Num() ? Look->HeroDress : Hero->Spec.Dress, Look->Colour);
	Sound(TEXT("clothes"), Hero->GetActorLocation());
	Tell(FString::Printf(TEXT("You are now dressed as: %s"), *Look->Name));
	Fact(TEXT("wears"), Outfit);
	const bool bWatched = People.ContainsByPredicate([this](const AZwPerson* Who)
	{
		const AZwMind* Mind = Who->IsUp() ? Cast<AZwMind>(Who->GetController()) : nullptr;
		return Mind && Mind->Mood == EZwMood::Fight && Mind->Sees(Hero->Chest(), Hero, 3000);
	});
	if (bWatched) Burnt.Add(Outfit);
	if (!Burnt.Contains(Outfit)) Hunted = FMath::Min(Hunted, 6.f);
}

void AZwGame::Heard(AZwPerson* Who, const FString& Text, const FString& Voice)
{
	if (!IsValid(Hero) || FVector::Dist(Who->GetActorLocation(), Hero->GetActorLocation()) > 1500) return;
	const double Now = GetWorld()->GetTimeSeconds();
	Lines.Add({ Who->Spec.Name, Text, Now, Now + 1.6 + Text.Len() * 0.055 });
	if (Lines.Num() > 3) Lines.RemoveAt(0);
	Ear->Speak(Voice, Who);
}

void AZwGame::Tell(const FString& Text)
{
	News = Text;
	NewsUntil = GetWorld()->GetTimeSeconds() + 2.5 + Text.Len() * 0.05;
}

// ---------------------------------------------------------------- goals

void AZwGame::Fact(const TCHAR* Kind, FName Of) { Facts.Add(FString::Printf(TEXT("%s:%s"), Kind, *Of.ToString().ToLower())); }

bool AZwGame::Holds(const FString& When) const
{
	FString Kind, Of;
	if (!When.Split(TEXT(":"), &Kind, &Of)) return false;
	if (Kind == TEXT("wears")) return IsValid(Hero) && Hero->Outfit == FName(*Of);
	if (Kind == TEXT("dead")) if (const AZwPerson* Who = Person(FName(*Of))) return Who->bDead;
	if (Kind == TEXT("near")) { const FZwSpot* At = Spot(FName(*Of)); return IsValid(Hero) && At && FVector::Dist(At->At, Hero->GetActorLocation()) < 400; }
	return Facts.Contains(FString::Printf(TEXT("%s:%s"), *Kind, *Of.ToLower()));
}

bool AZwGame::MayLeave() const
{
	for (const FZwGoal& Goal : Mission->Goals) if (!Goal.Optional && Goal.When != TEXT("left") && !Done.Contains(Goal.Id)) return false;
	return true;
}

void AZwGame::Follow()
{
	for (const FZwGoal& Goal : Mission->Goals)
	{
		if (Done.Contains(Goal.Id) || !Holds(Goal.When)) continue;
		Done.Add(Goal.Id);
		Tell(FString::Printf(TEXT("Done: %s"), *Goal.Say));
		Sound(TEXT("goal"), Hero->GetActorLocation());
	}
	for (const FZwStory& Story : Mission->Stories)
	{
		int32& At = Told.FindOrAdd(Story.Id);
		while (At < Story.Steps.Num() && Holds(Story.Steps[At].When))
		{
			FString Who, Where;
			if (Story.Steps[At].Then.Split(TEXT(">"), &Who, &Where))
			{
				if (const AZwPerson* Sent = Person(FName(*Who)); Sent && Sent->IsUp()) if (AZwMind* Mind = Cast<AZwMind>(Sent->GetController())) Mind->Send(FName(*Where));
			}
			++At;
		}
	}
}

void AZwGame::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);
	if (!Mission || !IsValid(Hero) || IsOver()) return;
	const double Now = GetWorld()->GetTimeSeconds();
	Lines.RemoveAll([Now](const FZwLine& Line) { return Line.Until < Now; });
	if (Hunted > 0)
	{
		bool bChased = false;
		for (const AZwPerson* Who : People) if (const AZwMind* Mind = Cast<AZwMind>(Who->GetController()); Mind && Mind->Mood == EZwMood::Fight) bChased = true;
		if (!bChased && (Hunted -= DeltaSeconds) <= 0) { bProvoked = false; Tell(TEXT("They have lost you")); }
	}
	if ((FollowIn -= DeltaSeconds) <= 0) { FollowIn = 0.25f; Follow(); }
}

void AZwGame::Leave(const FString& By)
{
	if (MayLeave()) Finish(true, FString::Printf(TEXT("You left by %s"), *By));
}

void AZwGame::Finish(bool bWon, const FString& Text)
{
	if (End) return;
	End = MakeShared<FZwEnd>();
	End->bWon = bWon;
	End->Text = Text;
	const bool bSilent = bWon && !Innocent && !Bodies && !Spotted;
	End->Rank = !bWon ? TEXT("Mission failed") : bSilent ? TEXT("A ghost") : !Innocent && !Spotted ? TEXT("A professional") : !Innocent ? TEXT("A specialist") : Innocent < 4 ? TEXT("A blunt tool") : TEXT("A butcher");
	const int32 Seconds = FMath::RoundToInt(GetWorld()->GetTimeSeconds() - Began);
	End->Rows = {
		{ TEXT("Time"), FString::Printf(TEXT("%d:%02d"), Seconds / 60, Seconds % 60) },
		{ TEXT("Others killed"), FString::FromInt(Innocent) },
		{ TEXT("Bodies found"), FString::FromInt(Bodies) },
		{ TEXT("Times spotted"), FString::FromInt(Spotted) },
	};
	UE_LOG(LogTemp, Display, TEXT("ZoawuPlay end won=%d rank=%s seconds=%d others=%d bodies=%d spotted=%d"), bWon, *End->Rank, Seconds, Innocent, Bodies, Spotted);
	Ear->EndMusic(bWon);
	if (IsValid(Hero)) Sound(bWon ? TEXT("won") : TEXT("lost"), Hero->GetActorLocation());
}

void AZwGame::Again() { UGameplayStatics::OpenLevel(this, FName(*UWorld::RemovePIEPrefix(GetWorld()->GetOutermost()->GetName()))); }
