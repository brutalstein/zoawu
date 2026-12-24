#pragma once
#include "CoreMinimal.h"
#include "ZwMission.generated.h"

/** What `packages/core/src/play/mission.ts` writes. The mission is data: nothing in this plugin knows one game from another. */

/** One choice from a collection of MetaHuman parts: a body, a head, hair, a shirt. */
USTRUCT()
struct FZwPiece
{
	GENERATED_BODY()
	UPROPERTY() FName Slot;
	UPROPERTY() FString Item;
	/** Dyes by how the name of the parameter begins, such as PrimaryColor. */
	UPROPERTY() TMap<FString, FLinearColor> Dyes;
	UPROPERTY() TMap<FName, float> Numbers;
};

/** A rigid piece worn on a bone. At is forward, right, up from the bone in the reference pose. */
USTRUCT()
struct FZwWorn
{
	GENERATED_BODY()
	UPROPERTY() FString Mesh;
	UPROPERTY() FName Bone;
	UPROPERTY() FVector At = FVector::ZeroVector;
	UPROPERTY() FVector Scale = FVector::OneVector;
	UPROPERTY() float Tilt = 0;
	UPROPERTY() FLinearColor Colour = FLinearColor::White;
	UPROPERTY() bool Shadow = false;
};

/** Somebody put together from the parts of a collection. What a choice allows depends on those before it. */
USTRUCT()
struct FZwDress
{
	GENERATED_BODY()
	UPROPERTY() FString Collection;
	UPROPERTY() FString Actor;
	UPROPERTY() TArray<FZwPiece> Pieces;
	UPROPERTY() TArray<FZwWorn> Worn;
};

USTRUCT()
struct FZwOutfit
{
	GENERATED_BODY()
	UPROPERTY() FName Id;
	UPROPERTY() FString Name;
	/** Tints a body that has no clothes of its own. */
	UPROPERTY() FLinearColor Colour = FLinearColor::White;
	/** The hero in these clothes. */
	UPROPERTY() FString HeroBody;
	UPROPERTY() FZwDress HeroDress;
};

USTRUCT()
struct FZwZone
{
	GENERATED_BODY()
	UPROPERTY() FName Id;
	UPROPERTY() FString Name;
	UPROPERTY() FVector At = FVector::ZeroVector;
	UPROPERTY() FVector Size = FVector::ZeroVector;
	UPROPERTY() float Yaw = 0;
	/** public, private (they ask you to leave) or hostile (they shoot). */
	UPROPERTY() FName Rule;
	UPROPERTY() TArray<FName> Allows;
	bool Holds(const FVector& Point) const;
};

USTRUCT()
struct FZwSpot
{
	GENERATED_BODY()
	UPROPERTY() FName Id;
	UPROPERTY() FVector At = FVector::ZeroVector;
	UPROPERTY() float Yaw = 0;
	/** A name in FZwMoves::Acts, or stand. */
	UPROPERTY() FName Act;
	/** The hero can stand in here and is one of many, when dressed like this. */
	/** Before a seat: whoever comes here sits down, whatever they do. */
	UPROPERTY() bool Seat = false;
	UPROPERTY() TArray<FName> Blends;
};

USTRUCT()
struct FZwStop
{
	GENERATED_BODY()
	UPROPERTY() FName Spot;
	UPROPERTY() float Seconds = 10;
	/** Said to whoever is near. */
	UPROPERTY() FString Says;
	UPROPERTY() FString Voice;
};

/** What somebody calls out when something happens. */
USTRUCT()
struct FZwBark
{
	GENERATED_BODY()
	UPROPERTY() FName Of;
	UPROPERTY() FString Says;
	UPROPERTY() FString Voice;
};

USTRUCT()
struct FZwPersonSpec
{
	GENERATED_BODY()
	UPROPERTY() FName Id;
	UPROPERTY() FString Name;
	/** target, guard, staff or guest. */
	UPROPERTY() FName Role;
	UPROPERTY() FName Outfit;
	/** A blueprint or a skeletal mesh. */
	UPROPERTY() FString Body;
	/** Or put together from parts. */
	UPROPERTY() FZwDress Dress;
	UPROPERTY() TArray<FZwStop> Route;
	UPROPERTY() TArray<FZwBark> Barks;
	UPROPERTY() bool Armed = false;
	/** Sees through these outfits. */
	UPROPERTY() TArray<FName> Knows;
	UPROPERTY() TArray<FName> Carries;
	/** Stays close to this person. */
	UPROPERTY() FName Guards;
	UPROPERTY() float Speed = 145;
};

USTRUCT()
struct FZwThingSpec
{
	GENERATED_BODY()
	UPROPERTY() FName Id;
	UPROPERTY() FString Name;
	/** pistol, wire, coin, poison, key, tool, clue, door, container, trap, exit, switch or outfit. */
	UPROPERTY() FName Kind;
	UPROPERTY() FVector At = FVector::ZeroVector;
	UPROPERTY() float Yaw = 0;
	UPROPERTY() FString Mesh;
	UPROPERTY() float Scale = 1;
	/** An item that somebody must have to use this. */
	UPROPERTY() FName Needs;
	/** For a trap: poison, crush, shock, drown or blast. For an outfit: which. */
	UPROPERTY() FName Does;
	/** Where the one that a trap waits for stands. */
	UPROPERTY() FName Spot;
	UPROPERTY() float Reach = 300;
	/** Doing this in sight of others is a crime. */
	UPROPERTY() bool Illegal = false;
	UPROPERTY() int32 Count = 1;
	UPROPERTY() bool Silenced = false;
	/** What the hero hears or reads. */
	UPROPERTY() FString Says;
	UPROPERTY() FVector Size = FVector(100, 12, 220);
};

USTRUCT()
struct FZwStep
{
	GENERATED_BODY()
	UPROPERTY() FString Say;
	/** has:item, wears:outfit, used:thing, dead:person, near:spot. */
	UPROPERTY() FString When;
	/** After the step, this person goes to this spot: `person>spot`. */
	UPROPERTY() FString Then;
};

USTRUCT()
struct FZwStory
{
	GENERATED_BODY()
	UPROPERTY() FName Id;
	UPROPERTY() FString Name;
	UPROPERTY() FString Hint;
	UPROPERTY() TArray<FZwStep> Steps;
};

USTRUCT()
struct FZwGoal
{
	GENERATED_BODY()
	UPROPERTY() FName Id;
	UPROPERTY() FString Say;
	UPROPERTY() FString When;
	UPROPERTY() bool Optional = false;
};

USTRUCT()
struct FZwWays
{
	GENERATED_BODY()
	/** Ways to stand still, and what somebody does between them now and then. */
	UPROPERTY() TArray<FString> Idle;
	UPROPERTY() TArray<FString> Breaks;
	/** Forward, then clockwise in steps of 45 degrees. One is enough for somebody who only walks ahead. */
	UPROPERTY() TArray<FString> Walk;
	UPROPERTY() TArray<FString> Jog;
	/** Both hands are on what is held. */
	UPROPERTY() bool Grips = false;
};

/** Something in the right hand during an act. How the fingers of the clip close says where it goes. */
USTRUCT()
struct FZwHold
{
	GENERATED_BODY()
	UPROPERTY() FString Mesh;
	UPROPERTY() float Scale = 1;
	/** How far up it is held: 0 at its foot, 1 at its top. */
	UPROPERTY() float Up = 0.5f;
	/** Turned in the hand, for what does not stand upright by itself. */
	UPROPERTY() FRotator Turn = FRotator::ZeroRotator;
};

USTRUCT()
struct FZwAct
{
	GENERATED_BODY()
	UPROPERTY() FString Clip;
	UPROPERTY() bool Loop = false;
	/** Legs go on with what they do. */
	UPROPERTY() bool Upper = false;
	/** From its end to its beginning: putting away is taking out, the other way round. */
	UPROPERTY() bool Back = false;
	/** Others that will do as well. Everybody has their own. */
	UPROPERTY() TArray<FString> Or;
	/** On a chair, a bench or whatever is there to sit on. */
	UPROPERTY() bool Seat = false;
	UPROPERTY() FZwHold Hold;
};

USTRUCT()
struct FZwMoves
{
	GENERATED_BODY()
	/** unarmed, pistol, crouch. */
	UPROPERTY() TMap<FName, FZwWays> Ways;
	UPROPERTY() TMap<FName, FZwAct> Acts;
};

/** One part of a sound: any of these recordings. */
USTRUCT()
struct FZwTake
{
	GENERATED_BODY()
	UPROPERTY() TArray<FString> Of;
	UPROPERTY() float Volume = 1;
	UPROPERTY() float Pitch = 1;
	UPROPERTY() float After = 0;
	UPROPERTY() float Far = 2000;
};

USTRUCT()
struct FZwSound
{
	GENERATED_BODY()
	UPROPERTY() TArray<FZwTake> Layers;
};

/** How it sounds to walk on what has one of these words in the name of its material. */
USTRUCT()
struct FZwGround
{
	GENERATED_BODY()
	UPROPERTY() TArray<FString> On;
	UPROPERTY() FString As;
};

/** Heard all the time, and how much of it is left under a roof. */
USTRUCT()
struct FZwAir
{
	GENERATED_BODY()
	UPROPERTY() TArray<FString> Of;
	UPROPERTY() float Volume = 1;
	UPROPERTY() float Inside = 1;
};

/** A trodden way. People rather take it than walk through what grows. */
USTRUCT()
struct FZwPath
{
	GENERATED_BODY()
	UPROPERTY() FVector A = FVector::ZeroVector;
	UPROPERTY() FVector B = FVector::ZeroVector;
	UPROPERTY() float Wide = 200;
};

USTRUCT()
struct FZwMission
{
	GENERATED_BODY()
	UPROPERTY() FString Title;
	UPROPERTY() FString Place;
	UPROPERTY() FString Briefing;
	UPROPERTY() FZwPersonSpec Hero;
	UPROPERTY() FVector Start = FVector::ZeroVector;
	UPROPERTY() float StartYaw = 0;
	UPROPERTY() TArray<FName> StartWith;
	UPROPERTY() TArray<FZwOutfit> Outfits;
	UPROPERTY() TArray<FZwZone> Zones;
	UPROPERTY() TArray<FZwSpot> Spots;
	UPROPERTY() TArray<FZwPersonSpec> People;
	UPROPERTY() TArray<FZwThingSpec> Things;
	UPROPERTY() TArray<FZwStory> Stories;
	UPROPERTY() TArray<FZwGoal> Goals;
	UPROPERTY() TArray<FZwPath> Paths;
	UPROPERTY() FZwMoves Moves;
	/** What is not there stays silent. */
	UPROPERTY() TMap<FName, FZwSound> Sounds;
	UPROPERTY() TArray<FZwGround> Ground;
	UPROPERTY() TArray<FZwAir> Around;
	UPROPERTY() FString Pistol;
	/** Recordings beside the mission, by the state that calls for them. */
	UPROPERTY() TMap<FName, FString> Music;

	/** Null and a reason when the file is no mission. */
	static TSharedPtr<FZwMission> Read(const FString& File, FString& Problem);
};
