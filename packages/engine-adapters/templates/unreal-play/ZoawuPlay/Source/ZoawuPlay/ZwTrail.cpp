#include "ZwTrail.h"
#include "ZwMission.h"
#include "Components/BoxComponent.h"
#include "EngineUtils.h"
#include "NavMesh/RecastNavMesh.h"
#include "NavModifierComponent.h"

AZwTrail::AZwTrail()
{
	Box = CreateDefaultSubobject<UBoxComponent>(TEXT("Box"));
	RootComponent = Box;
	Box->SetMobility(EComponentMobility::Movable);
	// The modifier takes the shape of what collides, and nothing may bump into it.
	Box->SetCollisionEnabled(ECollisionEnabled::QueryOnly);
	Box->SetCollisionResponseToAllChannels(ECR_Ignore);
	Box->SetCanEverAffectNavigation(false);
	Area = CreateDefaultSubobject<UNavModifierComponent>(TEXT("Area"));
	Area->AreaClass = UZwTrailArea::StaticClass();
}

void AZwTrail::Wild(UWorld* World, float Cost)
{
	GetMutableDefault<UNavArea_Default>()->DefaultCost = Cost;
	for (TActorIterator<ARecastNavMesh> It(World); It; ++It)
	{
		const int32 Id = It->GetAreaID(UNavArea_Default::StaticClass());
		if (Id != INDEX_NONE && It->GetDefaultQueryFilter().IsValid()) const_cast<FNavigationQueryFilter&>(*It->GetDefaultQueryFilter()).SetAreaCost(static_cast<uint8>(Id), Cost);
	}
}

void AZwTrail::Lie(const FZwPath& Path)
{
	const FVector Along = Path.B - Path.A;
	SetActorLocationAndRotation((Path.A + Path.B) / 2, Along.Rotation());
	Box->SetBoxExtent(FVector(Along.Size() / 2 + Path.Wide / 2, Path.Wide / 2, 160));
	Area->RefreshNavigationModifiers();
}
