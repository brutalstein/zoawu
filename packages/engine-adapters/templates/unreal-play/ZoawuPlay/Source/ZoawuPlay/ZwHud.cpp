#include "ZwHud.h"
#include "ZwGame.h"
#include "ZwHero.h"
#include "ZwMind.h"
#include "ZwThing.h"
#include "Components/SkeletalMeshComponent.h"
#include "Engine/GameViewportClient.h"
#include "Fonts/FontMeasure.h"
#include "Framework/Application/SlateApplication.h"
#include "GameFramework/PlayerController.h"
#include "Rendering/DrawElements.h"
#include "Styling/CoreStyle.h"

namespace
{
	const FLinearColor White(0.94f, 0.95f, 0.96f), Dim(0.72f, 0.75f, 0.78f), Red(0.86f, 0.09f, 0.07f), Amber(1, 0.62f, 0.12f), Shade(0.008f, 0.01f, 0.013f, 0.62f);

	/** One picture of the screen. Sizes are in units of a screen 1080 high. */
	struct FPen
	{
		const FGeometry& Space;
		FSlateWindowElementList& Out;
		int32 Layer;
		float Unit;
		FVector2f Size;

		FSlateFontInfo Font(float Points, bool bBold = false) const { return FCoreStyle::GetDefaultFontStyle(bBold ? "Bold" : "Regular", Points * Unit); }
		FVector2f Measure(const FString& Text, const FSlateFontInfo& Type) const { return FVector2f(FSlateApplication::Get().GetRenderer()->GetFontMeasureService()->Measure(Text, Type)); }
		void Box(FVector2f At, FVector2f Extent, FLinearColor Colour)
		{
			FSlateDrawElement::MakeBox(Out, ++Layer, Space.ToPaintGeometry(Extent, FSlateLayoutTransform(At)), FCoreStyle::Get().GetBrush("WhiteBrush"), ESlateDrawEffect::None, Colour);
		}
		/** `Align` 0 starts at the point, 0.5 has its middle there, 1 ends there. */
		float Text(FVector2f At, const FString& Words, float Points, FLinearColor Colour, float Align = 0, bool bBold = false)
		{
			const FSlateFontInfo Type = Font(Points, bBold);
			const FVector2f Extent = Measure(Words, Type);
			At.X -= Extent.X * Align;
			// A dark edge all round: words lie on a bright sky as often as on a dark floor.
			FSlateFontInfo Edge = Type;
			Edge.OutlineSettings = FFontOutlineSettings(FMath::Max(1, FMath::RoundToInt32(1.5f * Unit)), FLinearColor(0, 0, 0, 1));
			FSlateDrawElement::MakeText(Out, ++Layer, Space.ToPaintGeometry(Extent, FSlateLayoutTransform(At + FVector2f(0, 0.5f) * Unit)), Words, Edge, ESlateDrawEffect::None, FLinearColor(0, 0, 0, Colour.A * 0.6f));
			FSlateDrawElement::MakeText(Out, ++Layer, Space.ToPaintGeometry(Extent, FSlateLayoutTransform(At)), Words, Type, ESlateDrawEffect::None, Colour);
			return Extent.X;
		}
		void Line(const TArray<FVector2f>& Points, FLinearColor Colour, float Thick)
		{
			FSlateDrawElement::MakeLines(Out, ++Layer, Space.ToPaintGeometry(), Points, ESlateDrawEffect::None, Colour, true, Thick * Unit);
		}
		void Arc(FVector2f Middle, float Radius, float From, float To, FLinearColor Colour, float Thick)
		{
			TArray<FVector2f> Points;
			const int32 Steps = FMath::Max(2, FMath::CeilToInt(FMath::Abs(To - From) / 0.06f));
			for (int32 i = 0; i <= Steps; ++i) { const float A = FMath::Lerp(From, To, float(i) / Steps); Points.Add(Middle + FVector2f(FMath::Cos(A), FMath::Sin(A)) * Radius); }
			Line(Points, Colour, Thick);
		}
		TArray<FString> Wrap(const FString& Words, float Points, float Width) const
		{
			const FSlateFontInfo Type = Font(Points);
			TArray<FString> Each, Rows;
			Words.ParseIntoArray(Each, TEXT(" "));
			FString Row;
			for (const FString& Word : Each)
			{
				const FString Longer = Row.IsEmpty() ? Word : Row + TEXT(" ") + Word;
				if (!Row.IsEmpty() && Measure(Longer, Type).X > Width) { Rows.Add(Row); Row = Word; }
				else Row = Longer;
			}
			if (!Row.IsEmpty()) Rows.Add(Row);
			return Rows;
		}
		/** A key and what it does. */
		void Key(FVector2f At, const FString& Name, const FString& Words, FLinearColor Colour = White)
		{
			const FSlateFontInfo Type = Font(12, true);
			const float Wide = FMath::Max(26 * Unit, Measure(Name, Type).X + 14 * Unit);
			Box(At, FVector2f(Wide, 26 * Unit), FLinearColor(0.94f, 0.95f, 0.96f, 0.95f));
			const FVector2f Extent = Measure(Name, Type);
			FSlateDrawElement::MakeText(Out, ++Layer, Space.ToPaintGeometry(Extent, FSlateLayoutTransform(At + (FVector2f(Wide, 26 * Unit) - Extent) / 2)), Name, Type, ESlateDrawEffect::None, FLinearColor(0.01f, 0.01f, 0.012f));
			Text(At + FVector2f(Wide + 9 * Unit, 2 * Unit), Words, 14, Colour);
		}
	};
}

void SZwScreen::Construct(const FArguments& Args)
{
	Game = Args._Game;
	SetVisibility(EVisibility::HitTestInvisible);
}

int32 SZwScreen::OnPaint(const FPaintArgs& Args, const FGeometry& Space, const FSlateRect& Clip, FSlateWindowElementList& Out, int32 Layer, const FWidgetStyle& Style, bool bEnabled) const
{
	const AZwGame* Rules = Game.Get();
	if (!Rules || !Rules->Mission || !IsValid(Rules->Hero)) return Layer;
	AZwHero* Hero = Rules->Hero;
	const APlayerController* Player = Cast<APlayerController>(Hero->GetController());
	if (!Player) return Layer;
	const FVector2f Size(Space.GetLocalSize());
	FPen Pen{ Space, Out, Layer, Size.Y / 1080, Size };
	const float U = Pen.Unit;
	const FVector2f Middle = Size / 2;
	const double Now = Rules->GetWorld()->GetTimeSeconds();
	const auto Project = [&](const FVector& Point, FVector2f& At)
	{
		FVector2D On;
		if (!Player->ProjectWorldLocationToScreen(Point, On, true)) return false;
		At = FVector2f(On) / Space.Scale;
		return true;
	};

	if (Rules->End)
	{
		const FZwEnd& End = *Rules->End;
		Pen.Box(FVector2f::ZeroVector, Size, FLinearColor(0.004f, 0.005f, 0.007f, 0.86f));
		Pen.Box(FVector2f(Middle.X - 320 * U, 300 * U), FVector2f(64 * U, 5 * U), End.bWon ? White : Red);
		Pen.Text(FVector2f(Middle.X - 320 * U, 322 * U), End.Rank, 46, White, 0, true);
		Pen.Text(FVector2f(Middle.X - 320 * U, 396 * U), End.Text, 18, Dim);
		float Y = 470 * U;
		for (const auto& [Name, Value] : End.Rows)
		{
			Pen.Text(FVector2f(Middle.X - 320 * U, Y), Name, 17, Dim);
			Pen.Text(FVector2f(Middle.X + 320 * U, Y), Value, 17, White, 1, true);
			Y += 40 * U;
			Pen.Box(FVector2f(Middle.X - 320 * U, Y - 6 * U), FVector2f(640 * U, 1), FLinearColor(1, 1, 1, 0.12f));
		}
		Pen.Key(FVector2f(Middle.X - 320 * U, Y + 30 * U), TEXT("Enter"), TEXT("Play again"));
		return Pen.Layer;
	}

	// goals
	{
		float Y = 52 * U;
		const float X = 56 * U;
		for (const FZwGoal& Goal : Rules->Mission->Goals)
		{
			if (Goal.Optional) continue;
			const bool bDone = Rules->Done.Contains(Goal.Id);
			Pen.Box(FVector2f(X, Y + 5 * U), FVector2f(4 * U, 18 * U), bDone ? FLinearColor(1, 1, 1, 0.25f) : Red);
			Pen.Text(FVector2f(X + 16 * U, Y), Goal.Say, 15, bDone ? FLinearColor(1, 1, 1, 0.4f) : White);
			Y += 32 * U;
		}
		if (Rules->Mission->Stories.IsValidIndex(Rules->Following))
		{
			const FZwStory& Story = Rules->Mission->Stories[Rules->Following];
			const int32 Step = Rules->Told.FindRef(Story.Id);
			Y += 10 * U;
			Pen.Text(FVector2f(X, Y), Story.Name, 16, Amber, 0, true);
			Y += 28 * U;
			for (const FString& Row : Pen.Wrap(Story.Steps.IsValidIndex(Step) ? Story.Steps[Step].Say : TEXT("The way is open."), 14, 420 * U)) { Pen.Text(FVector2f(X, Y), Row, 14, White); Y += 24 * U; }
		}
		else if (Rules->Mission->Stories.Num()) Pen.Key(FVector2f(X, Y + 12 * U), TEXT("Tab"), TEXT("Opportunities"), Dim);
	}

	// where one is, and as whom
	{
		const FZwZone* Zone = Rules->ZoneAt(Hero->GetActorLocation());
		const FZwOutfit* Look = Rules->OutfitOf(Hero->Outfit);
		const bool bWrong = Zone && Zone->Rule != TEXT("public") && !Zone->Allows.Contains(Hero->Outfit);
		const float Y = Size.Y - 112 * U, X = 56 * U;
		if (bWrong)
		{
			const bool bHostile = Zone->Rule == TEXT("hostile");
			Pen.Box(FVector2f(X, Y - 40 * U), FVector2f(178 * U, 30 * U), bHostile ? Red : Amber);
			Pen.Text(FVector2f(X + 89 * U, Y - 37 * U), bHostile ? TEXT("HOSTILE AREA") : TEXT("TRESPASSING"), 13, bHostile ? White : FLinearColor(0.02f, 0.015f, 0), 0.5f, true);
		}
		Pen.Text(FVector2f(X, Y), Look ? Look->Name : TEXT(""), 19, Rules->Burnt.Contains(Hero->Outfit) ? Red : White, 0, true);
		Pen.Text(FVector2f(X, Y + 32 * U), Hero->HiddenIn ? TEXT("Hidden") : !Hero->Blend.IsNone() ? TEXT("Blending in") : Rules->IsHunted() ? TEXT("They are looking for you") : Zone ? Zone->Name : Rules->Mission->Place, 14, Rules->IsHunted() ? Red : Dim);
		if (Hero->Health < 99)
		{
			Pen.Box(FVector2f(X, Y + 62 * U), FVector2f(220 * U, 4 * U), FLinearColor(1, 1, 1, 0.18f));
			Pen.Box(FVector2f(X, Y + 62 * U), FVector2f(220 * U * FMath::Max(0.f, Hero->Health) / 100, 4 * U), Hero->Health < 35 ? Red : White);
		}
	}

	// what one holds
	{
		FZwThingSpec Gun;
		const float X = Size.X - 56 * U, Y = Size.Y - 112 * U;
		if (Hero->Pistol(Gun))
		{
			Pen.Text(FVector2f(X, Y), Hero->bDrawn ? FString::Printf(TEXT("%d / 12"), Hero->Rounds) : FString::Printf(TEXT("[1]  %s"), *Gun.Name), Hero->bDrawn ? 24 : 15, Hero->bDrawn ? White : Dim, 1, Hero->bDrawn);
		}
		if (const int32 Coins = Hero->Coins()) Pen.Text(FVector2f(X, Y + 36 * U), FString::Printf(TEXT("[2]  Coins  %d"), Coins), 15, Dim, 1);
	}

	// what can be done here
	{
		FVector2f At;
		if (Hero->HiddenIn) Pen.Key(FVector2f(Middle.X - 60 * U, Size.Y * 0.72f), TEXT("E"), Hero->Offer);
		else if (!Hero->Offer.IsEmpty() && Project(Hero->Near ? Hero->Near->Middle() : Hero->GetActorLocation() + FVector(0, 0, 40), At))
		{
			At.X = FMath::Clamp(At.X, 60 * U, Size.X - 360 * U);
			At.Y = FMath::Clamp(At.Y, 80 * U, Size.Y - 160 * U);
			Pen.Key(At, TEXT("E"), Hero->Offer, Hero->Lacks.IsEmpty() ? White : Dim);
			if (!Hero->Lacks.IsEmpty()) Pen.Text(At + FVector2f(36, 28) * U, FString::Printf(TEXT("Needs %s"), *Hero->Lacks), 12, Amber);
		}
		if (const AZwPerson* Who = Hero->Beside)
		{
			if (Project(Who->IsUp() ? Who->Chest() : Who->Body()->GetSocketLocation(TEXT("pelvis")) + FVector(0, 0, 45), At))
			{
				At.X = FMath::Clamp(At.X + 60 * U, 60 * U, Size.X - 360 * U);
				if (Who->IsUp()) Pen.Key(At, TEXT("G"), TEXT("Subdue"));
				else
				{
					Pen.Key(At, TEXT("G"), TEXT("Drag"));
					if (!Who->bDead) Pen.Key(At + FVector2f(0, 64 * U), TEXT("LMB"), TEXT("Finish"));
					if (!Who->bStripped) if (const FZwOutfit* Look = Rules->OutfitOf(Who->Outfit)) Pen.Key(At + FVector2f(0, 32 * U), TEXT("T"), FString::Printf(TEXT("Dress as %s"), *Look->Name));
				}
			}
		}
	}

	// who is watching, and from where
	for (const AZwPerson* Who : Rules->People)
	{
		const AZwMind* Mind = Cast<AZwMind>(Who->GetController());
		if (!Who->IsUp() || !Mind) continue;
		const bool bFights = Mind->Mood == EZwMood::Fight;
		const float Much = bFights ? 1 : Mind->Notice;
		const FVector To = Who->GetActorLocation() - Hero->GetActorLocation();
		if (Much > 0.02f)
		{
			const float Angle = FMath::DegreesToRadians(FRotator::NormalizeAxis(To.Rotation().Yaw - Hero->GetControlRotation().Yaw) - 90);
			const float Half = 0.06f + 0.16f * Much;
			Pen.Arc(Middle, 178 * U, Angle - 0.22f, Angle + 0.22f, FLinearColor(1, 1, 1, 0.16f), 5);
			Pen.Arc(Middle, 178 * U, Angle - Half, Angle + Half, bFights ? Red : FMath::Lerp(White, Amber, Much), 5);
		}
		FVector2f At;
		const bool bTarget = Who->Spec.Role == TEXT("target");
		if ((Hero->bInstinct || bTarget && To.Size() < 1200) && Project(Who->Eyes() + FVector(0, 0, 26), At))
		{
			const FLinearColor Colour = bTarget ? Red : Who->Spec.Knows.Contains(Hero->Outfit) ? Amber : White;
			Pen.Box(At - FVector2f(3, 3) * U, FVector2f(6, 6) * U, Colour);
			if (bTarget || Hero->bInstinct && To.Size() < 2500) Pen.Text(At - FVector2f(0, 30 * U), Who->Spec.Name, 12, Colour, 0.5f);
		}
	}
	if (Hero->bInstinct)
	{
		for (const AZwThing* Thing : Rules->Things)
		{
			FVector2f At;
			if (Thing->bUsed || Thing->Spec.Kind == TEXT("door") || FVector::Dist(Thing->Middle(), Hero->GetActorLocation()) > 4000 || !Project(Thing->Middle(), At)) continue;
			Pen.Box(At - FVector2f(2, 2) * U, FVector2f(4, 4) * U, Amber);
			Pen.Text(At + FVector2f(0, 8 * U), Thing->Spec.Name, 11, Amber, 0.5f);
		}
	}

	if (Hero->bAims)
	{
		const float Open = 7 + Hero->GetVelocity().Size() * 0.05f;
		for (const FVector2f& Way : { FVector2f(1, 0), FVector2f(-1, 0), FVector2f(0, 1), FVector2f(0, -1) }) Pen.Line({ Middle + Way * Open * U, Middle + Way * (Open + 9) * U }, White, 2);
		Pen.Box(Middle - FVector2f(1, 1) * U, FVector2f(2, 2) * U, White);
	}

	// what is said
	{
		float Y = Size.Y - 170 * U;
		for (int32 i = Rules->Lines.Num() - 1; i >= 0; --i)
		{
			const FZwLine& Line = Rules->Lines[i];
			const TArray<FString> Rows = Pen.Wrap(Line.Who + TEXT(": ") + Line.Text, 17, 900 * U);
			for (int32 r = Rows.Num() - 1; r >= 0; --r) { Pen.Text(FVector2f(Middle.X, Y), Rows[r], 17, White, 0.5f); Y -= 30 * U; }
		}
	}
	if (Now < Rules->NewsUntil)
	{
		const float Alpha = FMath::Clamp(static_cast<float>(Rules->NewsUntil - Now) * 2, 0.f, 1.f);
		const TArray<FString> Rows = Pen.Wrap(Rules->News, 18, 760 * U);
		float Wide = 0;
		for (const FString& Row : Rows) Wide = FMath::Max(Wide, Pen.Measure(Row, Pen.Font(18)).X);
		FLinearColor Back = Shade, Front = White;
		Back.A *= Alpha;
		Front.A = Alpha;
		Pen.Box(FVector2f(Middle.X - Wide / 2 - 26 * U, 118 * U), FVector2f(Wide + 52 * U, (24 + 32 * Rows.Num()) * U), Back);
		for (int32 i = 0; i < Rows.Num(); ++i) Pen.Text(FVector2f(Middle.X, (129 + 32 * i) * U), Rows[i], 18, Front, 0.5f);
	}
	return Pen.Layer;
}

void AZwHud::BeginPlay()
{
	Super::BeginPlay();
	AZwGame* Rules = GetWorld()->GetAuthGameMode<AZwGame>();
	if (UGameViewportClient* View = GetWorld()->GetGameViewport(); View && Rules)
	{
		Screen = SNew(SZwScreen).Game(Rules);
		View->AddViewportWidgetContent(Screen.ToSharedRef(), 10);
	}
}

void AZwHud::EndPlay(const EEndPlayReason::Type Reason)
{
	if (UGameViewportClient* View = GetWorld()->GetGameViewport(); View && Screen) View->RemoveViewportWidgetContent(Screen.ToSharedRef());
	Super::EndPlay(Reason);
}
