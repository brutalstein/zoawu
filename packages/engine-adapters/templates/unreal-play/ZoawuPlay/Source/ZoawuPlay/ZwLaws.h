#pragma once

#include "CoreMinimal.h"

/**
 * What holds in every world, whatever the game is about. A trial looks at everybody several times a second, and is lost
 * when a law was broken: so a fault of the place, of the ways or of a body cannot go unseen into a finished game.
 */
class FZwLaws
{
public:
	void Watch(class AZwGame* Game, float DeltaSeconds);
	/** The trial itself put them where they are now: that is no leap. */
	void Put(const class AZwPerson* Who) { Known.FindOrAdd(Who).At = FVector::ZeroVector; }
	/** Breaks the laws on purpose (-ZwBreakLaws), to see that the watch is awake. */
	static void Defy(class AZwGame* Game);
	/** Seconds that each law was broken, by all together. */
	FString Say() const;

private:
	enum ELaw { Floats, Lost, Inside, Shares, Leaps, Falls, Torn, Count };
	void Break(ELaw Law, const class AZwPerson* Who, float Seconds, const FString& How = FString());
	float Broken[Count] = {};
	/** Where everybody was, and for how long a law has been broken by them without a break. */
	struct FKnown { FVector At = FVector::ZeroVector; float For[Count] = {}; bool bTold[Count] = {}, bLost = false; double Last = -1; };
	TMap<TWeakObjectPtr<const class AZwPerson>, FKnown> Known;
	float LookIn = 0;
	int32 Turn = 0, Cursor = 0;
};
