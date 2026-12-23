#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "NavAreas/NavArea.h"
#include "NavAreas/NavArea_Default.h"
#include "ZwTrail.generated.h"

struct FZwPath;
class UBoxComponent;
class UNavModifierComponent;

/** Ground that is as easy to walk on as any. What is off the paths costs more, see `AZwTrail::Wild`. */
UCLASS()
class UZwTrailArea : public UNavArea
{
	GENERATED_BODY()
public:
	UZwTrailArea() { DefaultCost = 1; }
};

/** Has people keep to a path of the mission. */
UCLASS()
class AZwTrail : public AActor
{
	GENERATED_BODY()
public:
	AZwTrail();
	/** How much longer a way may be when it goes by the paths. Told before the ways of a place are worked out. */
	static void Wild(UWorld* World, float Cost);
	void Lie(const FZwPath& Path);

private:
	UPROPERTY() TObjectPtr<UBoxComponent> Box;
	UPROPERTY() TObjectPtr<UNavModifierComponent> Area;
};
