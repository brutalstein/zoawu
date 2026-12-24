#pragma once
#include "GameFramework/GameModeBase.h"
#include "ZwMission.h"
#include "ZwGame.generated.h"

class AZwHero;
class UZwEar;
class AZwMind;
class AZwPerson;
class AZwThing;
class UZwClips;

/** What somebody makes of what they see the hero do, and how fast they are sure of it. */
struct FZwVerdict
{
	FName Why;
	float Rate = 0;
};

struct FZwLine
{
	FString Who, Text;
	double Since = 0, Until = 0;
};

struct FZwEnd
{
	bool bWon = false;
	FString Text, Rank;
	TArray<TPair<FString, FString>> Rows;
};

/** Reads the mission, puts everybody in their place, and keeps the rules. */
UCLASS()
class AZwGame : public AGameModeBase
{
	GENERATED_BODY()
public:
	AZwGame();
	virtual void InitGame(const FString& MapName, const FString& Options, FString& Problem) override;
	virtual void StartPlay() override;
	virtual void EndPlay(const EEndPlayReason::Type Reason) override;
	virtual void Tick(float DeltaSeconds) override;
	virtual AActor* ChoosePlayerStart_Implementation(AController* Player) override;
	virtual APawn* SpawnDefaultPawnFor_Implementation(AController* NewPlayer, AActor* StartSpot) override;

	// what there is
	const FZwOutfit* OutfitOf(FName Id) const;
	const FZwSpot* Spot(FName Id) const;
	const FZwZone* ZoneAt(const FVector& Point) const;
	AZwPerson* Person(FName Id) const;
	AZwPerson* PersonOf(const AActor* Actor) const;
	AZwThing* Thing(FName Id) const;
	FString NameOf(FName Id) const;
	USkeletalMesh* PistolMesh() const;
	const TArray<AZwPerson*> Fallen() const;
	AZwPerson* NearestUp(const FVector& At, float Within) const;
	bool AnybodyNear(const FVector& At, float Within) const;
	/** Projected start point on the navmesh, cached once the ways are built. */
	bool WayStart(FVector& Out) const;

	// what happens
	FZwVerdict Judge(const AZwPerson* Eye) const;
	void Noise(const FVector& At, float Radius, FName What, AZwPerson* By);
	void Sound(FName Name, const FVector& At, const FString& Own = FString());
	/** From how far away it is seen that somebody busies themselves with what is not theirs. */
	static constexpr float Tampering = 900;
	/** `Reach`: from how far away it looks like one. */
	void Crime(AZwPerson* Who, float Seconds, float Reach = 1e6f);
	void Seen(AZwMind* By, FName Why);
	void Seen(AZwPerson* By, FName Why);
	void CallGuards(const FVector& At);
	void BodyFound(AZwPerson* Body, AZwPerson* By);
	void Revive(AZwPerson* Body);
	void Forget(AZwPerson* Who);
	FVector Refuge(const AZwPerson* From) const;
	void WasHurt(AZwPerson* Who, AZwPerson* By);
	void WentDown(AZwPerson* Who);
	void CameTo(AZwPerson* Who, FName Spot);
	/** People who fight together do not all shoot in the same moment. */
	bool MayShoot() const;
	/** Lets fall what hangs above somebody. Returns the seconds until it is down there, or 0 where nothing hangs. */
	float Drop(const FVector& Head) const;
	void Arm(AZwThing* Trap);
	void Drag(AZwPerson* Body);
	AZwPerson* Dragged() const;
	void HideHero(AZwThing* In);
	void Dress(FName Outfit, AZwPerson* From);
	bool IsBurnt(FName Outfit) const { return Burnt.Contains(Outfit); }
	void Leave(const FString& By);
	bool MayLeave() const;
	void Fact(const TCHAR* Kind, FName Of);
	bool Holds(const FString& When) const;
	void Heard(AZwPerson* Who, const FString& Text, const FString& Voice);
	void Tell(const FString& Text);

	bool IsHunted() const { return Hunted > 0; }
	/** The hero has been seen with a weapon, at a crime, or where guards shoot. */
	void Provoke() { bProvoked = true; }
	bool IsProvoked() const { return bProvoked; }
	bool IsTrapSet() const { return Armed.Num() > 0 || Falling > 0; }
	bool IsOver() const { return End.IsValid(); }
	void Again();

	UPROPERTY() TObjectPtr<AZwHero> Hero;
	UPROPERTY() TObjectPtr<UZwClips> Clips;
	UPROPERTY() TObjectPtr<UZwEar> Ear;
	UPROPERTY() TArray<TObjectPtr<AZwPerson>> People;
	UPROPERTY() TArray<TObjectPtr<AZwThing>> Things;
	TSharedPtr<FZwMission> Mission;
	TArray<FZwLine> Lines;
	FString News;
	double NewsUntil = 0;
	TSharedPtr<FZwEnd> End;
	void LeaveClothes();
	TSet<FName> Burnt;  // outfits that they look for
	TMap<FName, int32> Told;  // how far each story is
	TSet<FName> Done;
	int32 Following = -1;
	double Began = 0;
	/** Nobody minds what the hero does. For trying whether a way can be gone at all. */
	bool bGhost = false;

private:
	void Finish(bool bWon, const FString& Text);
	void Follow();

	UPROPERTY() TObjectPtr<AZwPerson> InHand;
	TArray<TWeakObjectPtr<AZwThing>> Armed;
	TSet<FString> Facts;
	double GuiltyUntil = -1, TampersUntil = -1;
	float Hunted = 0, FollowIn = 0;
	bool bProvoked = false;
	int32 Falling = 0, Killed = 0, Innocent = 0, Bodies = 0, Spotted = 0;
	mutable FVector StartWay = FVector::ZeroVector;
	mutable bool bHasStart = false;
};
