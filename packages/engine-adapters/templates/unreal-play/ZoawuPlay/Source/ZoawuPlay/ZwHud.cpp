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
	const FLinearColor White(0.94f, 0.95f, 0.96f), Dim(0.67f, 0.71f, 0.75f), Red(0.95f, 0.24f, 0.19f), Amber(1, 0.70f, 0.28f), Shade(0.009f, 0.012f, 0.016f, 0.82f);
	constexpr float Small = 20, Copy = 26, Lead = 32, Title = 54;

	/** One picture of the screen. Sizes are in units of a screen 1080 high. */
	struct FPen
	{
		const FGeometry& Space;
		FSlateWindowElementList& Out;
		int32 Layer;
		float Unit;

		FSlateFontInfo Font(float Points, bool bBold = false) const { return FCoreStyle::GetDefaultFontStyle(bBold ? "Bold" : "Regular", FMath::Max(Points * Unit, 16.f / Space.Scale)); }
		FVector2f Measure(const FString& Text, const FSlateFontInfo& Type) const { return FVector2f(FSlateApplication::Get().GetRenderer()->GetFontMeasureService()->Measure(Text, Type)); }
		float Row(float Points) const { return Measure(TEXT("Ag"), Font(Points)).Y + 4 * Unit; }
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
			At.X = FMath::RoundToFloat(At.X * Space.Scale) / Space.Scale;
			At.Y = FMath::RoundToFloat(At.Y * Space.Scale) / Space.Scale;
			const float Down = FMath::Max(1.f, FMath::RoundToFloat(1.5f * Unit * Space.Scale)) / Space.Scale;
			// Words stand on leaves and on white sand alike: a dark rim keeps them readable on both.
			FSlateFontInfo Dark = Type;
			Dark.OutlineSettings = FFontOutlineSettings(2, FLinearColor(0, 0, 0, Colour.A * 0.4f));
			FSlateDrawElement::MakeText(Out, ++Layer, Space.ToPaintGeometry(Extent, FSlateLayoutTransform(At + FVector2f(0, Down))), Words, Dark, ESlateDrawEffect::None, FLinearColor(0, 0, 0, Colour.A * 0.6f));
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
			Words.ParseIntoArrayWS(Each);
			FString Row;
			for (const FString& Word : Each)
			{
				const FString Longer = Row.IsEmpty() ? Word : Row + TEXT(" ") + Word;
				if (Measure(Longer, Type).X <= Width) { Row = Longer; continue; }
				if (!Row.IsEmpty()) Rows.Add(MoveTemp(Row));
				Row = Word;
				while (Row.Len() > 1 && Measure(Row, Type).X > Width)
				{
					int32 Cut = Row.Len() - 1;
					while (Cut > 1 && Measure(Row.Left(Cut), Type).X > Width) --Cut;
					Rows.Add(Row.Left(Cut));
					Row.RightChopInline(Cut);
				}
			}
			if (!Row.IsEmpty()) Rows.Add(Row);
			return Rows;
		}
		float KeyCap(const FString& Name) const { return FMath::Max(26 * Unit, Measure(Name, Font(Small, true)).X + 16 * Unit); }
		/** A key and what it does, with room for the measured text. */
		void Key(FVector2f At, const FString& Name, const FString& Words, FLinearColor Colour = White, float Room = 0)
		{
			const FSlateFontInfo Type = Font(Small, true);
			const float Wide = KeyCap(Name), High = Row(Copy) + 3 * Unit;
			Box(At, FVector2f(Wide, High), FLinearColor(0.87f, 0.89f, 0.91f, 0.96f));
			const FVector2f Extent = Measure(Name, Type);
			FSlateDrawElement::MakeText(Out, ++Layer, Space.ToPaintGeometry(Extent, FSlateLayoutTransform(At + (FVector2f(Wide, High) - Extent) / 2)), Name, Type, ESlateDrawEffect::None, FLinearColor(0.01f, 0.01f, 0.012f));
			At += FVector2f(Wide + 10 * Unit, (High - Measure(TEXT("Ag"), Font(Copy)).Y) / 2);
			if (Room <= 0) Text(At, Words, Copy, Colour);
			else for (const FString& Line : Wrap(Words, Copy, Room - Wide - 10 * Unit))
			{
				Text(At, Line, Copy, Colour);
				At.Y += Row(Copy);
			}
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
	if (Size.X <= 0 || Size.Y <= 0 || Space.Scale <= 0) return Layer;
	FPen Pen{ Space, Out, Layer, Size.Y / 1080 };
	const float U = Pen.Unit;
	const float Margin = FMath::Min(48 * U, Size.X * 0.06f);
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
		const float Wide = FMath::Min(680 * U, Size.X - 2 * Margin), X = Middle.X - Wide / 2;
		float Y = FMath::Max(52 * U, Middle.Y - 250 * U);
		Pen.Box(FVector2f::ZeroVector, Size, FLinearColor(0.004f, 0.005f, 0.007f, 0.86f));
		Pen.Box(FVector2f(X, Y), FVector2f(48 * U, 4 * U), End.bWon ? White : Red);
		Y += 22 * U;
		Pen.Text(FVector2f(X, Y), End.Rank, Title, White, 0, true);
		Y += Pen.Row(Title) + 14 * U;
		for (const FString& Row : Pen.Wrap(End.Text, Copy, Wide))
		{
			Pen.Text(FVector2f(X, Y), Row, Copy, Dim);
			Y += Pen.Row(Copy);
		}
		Y += 30 * U;
		for (const auto& [Name, Value] : End.Rows)
		{
			Pen.Box(FVector2f(X, Y), FVector2f(Wide, 1 / Space.Scale), FLinearColor(1, 1, 1, 0.14f));
			Pen.Text(FVector2f(X, Y + 8 * U), Name, Small, Dim);
			Pen.Text(FVector2f(X + Wide, Y + 8 * U), Value, Copy, White, 1, true);
			Y += Pen.Row(Copy) + 16 * U;
		}
		Pen.Key(FVector2f(X, Y + 20 * U), TEXT("Enter"), TEXT("Play again"));
		return Pen.Layer;
	}

	// goals
	{
		float Y = 52 * U;
		const float X = Margin, Wide = FMath::Min(540 * U, Size.X * 0.42f);
		for (const FZwGoal& Goal : Rules->Mission->Goals)
		{
			if (Goal.Optional) continue;
			const bool bDone = Rules->Done.Contains(Goal.Id);
			Pen.Box(FVector2f(X, Y + 4 * U), FVector2f(3 * U, Pen.Row(Copy) - 8 * U), bDone ? Dim : White);
			for (const FString& Row : Pen.Wrap(Goal.Say, Copy, Wide - 15 * U))
			{
				Pen.Text(FVector2f(X + 15 * U, Y), Row, Copy, bDone ? Dim : White);
				Y += Pen.Row(Copy);
			}
			Y += 8 * U;
		}
		if (Rules->Mission->Stories.IsValidIndex(Rules->Following))
		{
			const FZwStory& Story = Rules->Mission->Stories[Rules->Following];
			const int32 Step = Rules->Told.FindRef(Story.Id);
			Y += 10 * U;
			Pen.Text(FVector2f(X, Y), Story.Name, Copy, Amber, 0, true);
			Y += Pen.Row(Copy) + 4 * U;
			for (const FString& Row : Pen.Wrap(Story.Steps.IsValidIndex(Step) ? Story.Steps[Step].Say : TEXT("The way is open."), Small, Wide)) { Pen.Text(FVector2f(X, Y), Row, Small, White); Y += Pen.Row(Small); }
		}
		else if (Rules->Mission->Stories.Num()) Pen.Key(FVector2f(X, Y + 12 * U), TEXT("Tab"), TEXT("Opportunities"), Dim);
	}

	// where one is, and as whom
	{
		const FZwZone* Zone = Rules->ZoneAt(Hero->GetActorLocation());
		const FZwOutfit* Look = Rules->OutfitOf(Hero->Outfit);
		const bool bWrong = Zone && Zone->Rule != TEXT("public") && !Zone->Allows.Contains(Hero->Outfit);
		const float Y = Size.Y - Margin - Pen.Row(Lead) - Pen.Row(Small) - 12 * U, X = Margin;
		if (bWrong)
		{
			const bool bHostile = Zone->Rule == TEXT("hostile");
			const FString Warning = bHostile ? TEXT("Hostile area") : TEXT("Trespassing");
			const float High = Pen.Row(Small) + 8 * U, At = Y - High - 10 * U;
			const FLinearColor Colour = bHostile ? Red : Amber;
			Pen.Box(FVector2f(X, At), FVector2f(Pen.Measure(Warning, Pen.Font(Small, true)).X + 24 * U, High), Shade);
			Pen.Box(FVector2f(X, At), FVector2f(3 * U, High), Colour);
			Pen.Text(FVector2f(X + 12 * U, At + 6 * U), Warning, Small, Colour, 0, true);
		}
		Pen.Text(FVector2f(X, Y), Look ? Look->Name : TEXT(""), Lead, Rules->Burnt.Contains(Hero->Outfit) ? Red : White, 0, true);
		Pen.Text(FVector2f(X, Y + Pen.Row(Lead)), Hero->HiddenIn ? TEXT("Hidden") : !Hero->Blend.IsNone() ? TEXT("Blending in") : Rules->IsHunted() ? TEXT("They are looking for you") : Zone ? Zone->Name : Rules->Mission->Place, Small, Rules->IsHunted() ? Red : Dim);
		if (Hero->Health < 99)
		{
			Pen.Box(FVector2f(X, Size.Y - Margin - 4 * U), FVector2f(220 * U, 4 * U), FLinearColor(1, 1, 1, 0.18f));
			Pen.Box(FVector2f(X, Size.Y - Margin - 4 * U), FVector2f(220 * U * FMath::Max(0.f, Hero->Health) / 100, 4 * U), Hero->Health < 35 ? Red : White);
		}
	}

	// what one holds
	{
		FZwThingSpec Gun;
		const float X = Size.X - Margin, Y = Size.Y - Margin - Pen.Row(Lead) - Pen.Row(Small) - 12 * U;
		if (Hero->Pistol(Gun))
		{
			Pen.Text(FVector2f(X, Y), Hero->bDrawn ? FString::Printf(TEXT("%d / 12"), Hero->Rounds) : FString::Printf(TEXT("[1]  %s"), *Gun.Name), Hero->bDrawn ? Lead : Copy, Hero->bDrawn ? White : Dim, 1, Hero->bDrawn);
		}
		if (const int32 Coins = Hero->Coins()) Pen.Text(FVector2f(X, Y + Pen.Row(Lead)), FString::Printf(TEXT("[2]  Coins  %d"), Coins), Small, Dim, 1);
	}

	// what can be done here
	{
		FVector2f At;
		if (Hero->HiddenIn) Pen.Key(FVector2f(Middle.X - 60 * U, Size.Y * 0.72f), TEXT("E"), Hero->Offer, White, Middle.X - Margin);
		else if (!Hero->Offer.IsEmpty())
		{
			if (!Project(Hero->Near ? Hero->Near->Middle() : Hero->Chest(), At)) At = Middle;
			const FBox Body = Hero->Body()->Bounds.GetBox();
			FVector From;
			FRotator View;
			Player->GetPlayerViewPoint(From, View);
			const FVector Forward = View.Vector();
			FVector2f Lo = Size, Hi = FVector2f::ZeroVector;
			for (int32 Corner = 0; Corner < 8; ++Corner)
			{
				FVector Point(Corner & 1 ? Body.Max.X : Body.Min.X, Corner & 2 ? Body.Max.Y : Body.Min.Y, Corner & 4 ? Body.Max.Z : Body.Min.Z);
				// Close to a wall, the camera can cut the bounds. Keep the projected edge conservative.
				const double Ahead = FVector::DotProduct(Point - From, Forward);
				Point += Forward * FMath::Max(0.0, 1.0 - Ahead);
				FVector2f Edge;
				if (!Project(Point, Edge)) continue;
				Lo.X = FMath::Min(Lo.X, Edge.X);
				Lo.Y = FMath::Min(Lo.Y, Edge.Y);
				Hi.X = FMath::Max(Hi.X, Edge.X);
				Hi.Y = FMath::Max(Hi.Y, Edge.Y);
			}
			const float Gap = 24 * U, Pad = 10 * U;
			const float Left = FMath::Clamp(Lo.X - Gap, Margin, Size.X - Margin);
			const float Right = FMath::Clamp(Hi.X + Gap, Margin, Size.X - Margin);
			const float Cap = Pen.KeyCap(TEXT("E")) + 10 * U;
			const FString Needs = Hero->Lacks.IsEmpty() ? FString() : FString::Printf(TEXT("Needs %s"), *Hero->Lacks);
			const float Wanted = Cap + FMath::Max(Pen.Measure(Hero->Offer, Pen.Font(Copy)).X, Pen.Measure(Needs, Pen.Font(Small)).X) + 2 * Pad;
			const bool bRight = Size.X - Margin - Right >= Wanted || Size.X - Margin - Right >= Left - Margin;
			const float Beside = bRight ? Size.X - Margin - Right : Left - Margin;
			const bool bBeside = Beside >= FMath::Min(Wanted, Cap + 2 * Pad + 96 * U);
			const float Wide = FMath::Min(Wanted, bBeside ? Beside : Size.X - 2 * Margin);
			if (Wide > Cap + 2 * Pad)
			{
				const float Room = Wide - Cap - 2 * Pad;
				const TArray<FString> Offer = Pen.Wrap(Hero->Offer, Copy, Room);
				const TArray<FString> Details = Pen.Wrap(Needs, Small, Room);
				const float High = 2 * Pad + 3 * U + Offer.Num() * Pen.Row(Copy) + Details.Num() * Pen.Row(Small);
				const float Above = FMath::Min(Lo.Y - Gap - High, Size.Y - Margin - High);
				const float Below = FMath::Max(Hi.Y + Gap, Margin);
				if (bBeside || Above >= Margin || Below + High <= Size.Y - Margin)
				{
					const float X = bBeside ? (bRight ? Right : Left - Wide) : FMath::Clamp(Middle.X - Wide / 2, Margin, Size.X - Margin - Wide);
					const float Y = bBeside ? FMath::Clamp(At.Y, Margin, FMath::Max(Margin, Size.Y - 210 * U - High)) : Above >= Margin ? Above : Below;
					const FVector2f Start(X, Y);
					Pen.Box(Start, FVector2f(Wide, High), Shade);
					Pen.Key(Start + FVector2f(Pad, Pad), TEXT("E"), Hero->Offer, Details.IsEmpty() ? White : Dim, Wide - 2 * Pad);
					float Row = Y + Pad + Offer.Num() * Pen.Row(Copy) + 3 * U;
					for (const FString& Detail : Details)
					{
						Pen.Text(FVector2f(X + Pad + Cap, Row), Detail, Small, Amber);
						Row += Pen.Row(Small);
					}
				}
			}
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
					const float Step = Pen.Row(Copy) + 9 * U;
					if (!Who->bDead) Pen.Key(At + FVector2f(0, 2 * Step), TEXT("LMB"), TEXT("Finish"));
					if (!Who->bStripped) if (const FZwOutfit* Look = Rules->OutfitOf(Who->Outfit)) Pen.Key(At + FVector2f(0, Step), TEXT("T"), FString::Printf(TEXT("Dress as %s"), *Look->Name));
				}
			}
		}
	}

	// who is watching, and from where
	static const FName TargetRole(TEXT("target")), DoorKind(TEXT("door"));
	for (const AZwPerson* Who : Rules->People)
	{
		if (!IsValid(Who) || !Who->IsUp()) continue;
		const AZwMind* Mind = Cast<AZwMind>(Who->GetController());
		if (!Mind) continue;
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
		const bool bTarget = Who->Spec.Role == TargetRole;
		if ((Hero->bInstinct || bTarget && To.Size() < 1200) && Project(Who->Eyes() + FVector(0, 0, 26), At))
		{
			const FLinearColor Colour = bTarget ? Red : Who->Spec.Knows.Contains(Hero->Outfit) ? Amber : White;
			Pen.Box(At - FVector2f(3, 3) * U, FVector2f(6, 6) * U, Colour);
			if (bTarget || Hero->bInstinct && To.Size() < 2500) Pen.Text(At - FVector2f(0, Pen.Row(Small) + 4 * U), Who->Spec.Name, Small, Colour, 0.5f);
		}
	}
	if (Hero->bInstinct)
	{
		for (const AZwThing* Thing : Rules->Things)
		{
			FVector2f At;
			if (!IsValid(Thing) || Thing->bUsed || Thing->Spec.Kind == DoorKind || FVector::Dist(Thing->Middle(), Hero->GetActorLocation()) > 4000 || !Project(Thing->Middle(), At)) continue;
			Pen.Box(At - FVector2f(2, 2) * U, FVector2f(4, 4) * U, Amber);
			Pen.Text(At + FVector2f(0, 8 * U), Thing->Spec.Name, Small, Amber, 0.5f);
		}
	}

	if (Hero->bAims)
	{
		const float Open = 7 + Hero->GetVelocity().Size() * 0.05f;
		for (const FVector2f& Way : { FVector2f(1, 0), FVector2f(-1, 0), FVector2f(0, 1), FVector2f(0, -1) }) Pen.Line({ Middle + Way * Open * U, Middle + Way * (Open + 9) * U }, White, 2);
		Pen.Box(Middle - FVector2f(1, 1) * U, FVector2f(2, 2) * U, White);
	}

	// The latest voice has the plate. Long speech advances two rows at a time.
	if (!Rules->Lines.IsEmpty())
	{
		const FZwLine& Line = Rules->Lines.Last();
		const float Pad = 16 * U;
		const float Limit = FMath::Min(1150 * U, Size.X - 2 * Margin) - 2 * Pad;
		const FSlateFontInfo SpeakerType = Pen.Font(Small, true), SpeechType = Pen.Font(Copy);
		FString Speaker = Line.Who;
		if (Pen.Measure(Speaker, SpeakerType).X > Limit * 0.36f)
		{
			while (Speaker.Len() > 1 && Pen.Measure(Speaker + TEXT("\u2026"), SpeakerType).X > Limit * 0.36f) Speaker.LeftChopInline(1);
			Speaker += TEXT("\u2026");
		}
		const float Label = Pen.Measure(Speaker, SpeakerType).X + Pad;
		const TArray<FString> Rows = Pen.Wrap(Line.Text, Copy, Limit - Label);
		if (!Rows.IsEmpty())
		{
			const int32 Pages = (Rows.Num() + 1) / 2;
			const double Elapsed = FMath::Clamp((Now - Line.Since) / FMath::Max(Line.Until - Line.Since, 0.01), 0.0, 1.0);
			const int32 First = 2 * FMath::Min(Pages - 1, FMath::FloorToInt(Elapsed * Pages));
			const int32 Count = FMath::Min(2, Rows.Num() - First);
			float Wide = Pen.Measure(Rows[First], SpeechType).X;
			if (Count == 2) Wide = FMath::Max(Wide, Pen.Measure(Rows[First + 1], SpeechType).X);
			Wide += Label + 2 * Pad;
			const float Step = Pen.Row(Copy), High = Count * Step + 18 * U;
			const float X = Middle.X - Wide / 2, Y = Size.Y - 150 * U - High;
			Pen.Box(FVector2f(X, Y), FVector2f(Wide, High), Shade);
			Pen.Text(FVector2f(X + Pad, Y + 9 * U + (Pen.Measure(TEXT("Ag"), SpeechType).Y - Pen.Measure(TEXT("Ag"), SpeakerType).Y) / 2), Speaker, Small, Amber, 0, true);
			for (int32 i = 0; i < Count; ++i) Pen.Text(FVector2f(X + Pad + Label, Y + 9 * U + i * Step), Rows[First + i], Copy, White);
		}
	}
	if (Now < Rules->NewsUntil)
	{
		const float Alpha = FMath::Clamp(static_cast<float>(Rules->NewsUntil - Now) * 2, 0.f, 1.f);
		const TArray<FString> Rows = Pen.Wrap(Rules->News, Copy, FMath::Min(850 * U, Size.X - 2 * Margin - 48 * U));
		float Wide = 0;
		for (const FString& Row : Rows) Wide = FMath::Max(Wide, Pen.Measure(Row, Pen.Font(Copy)).X);
		FLinearColor Back = Shade, Front = White;
		Back.A *= Alpha;
		Front.A = Alpha;
		const float Step = Pen.Row(Copy);
		Pen.Box(FVector2f(Middle.X - Wide / 2 - 24 * U, 112 * U), FVector2f(Wide + 48 * U, 22 * U + Step * Rows.Num()), Back);
		for (int32 i = 0; i < Rows.Num(); ++i) Pen.Text(FVector2f(Middle.X, 123 * U + Step * i), Rows[i], Copy, Front, 0.5f);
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
	Screen.Reset();
	Super::EndPlay(Reason);
}
