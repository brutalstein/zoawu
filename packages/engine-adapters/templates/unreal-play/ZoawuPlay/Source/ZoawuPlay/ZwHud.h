#pragma once
#include "GameFramework/HUD.h"
#include "Widgets/SLeafWidget.h"
#include "ZwHud.generated.h"

class AZwGame;

/** Everything on the screen, drawn in one go: goals, prompts, who is watching, and the end. */
class SZwScreen : public SLeafWidget
{
public:
	SLATE_BEGIN_ARGS(SZwScreen) {}
		SLATE_ARGUMENT(TWeakObjectPtr<AZwGame>, Game)
	SLATE_END_ARGS()
	void Construct(const FArguments& Args);
	virtual int32 OnPaint(const FPaintArgs& Args, const FGeometry& Space, const FSlateRect& Clip, FSlateWindowElementList& Out, int32 Layer, const FWidgetStyle& Style, bool bEnabled) const override;
	virtual FVector2D ComputeDesiredSize(float) const override { return FVector2D(1920, 1080); }
	virtual bool ComputeVolatility() const override { return true; }

private:
	TWeakObjectPtr<AZwGame> Game;
};

UCLASS()
class AZwHud : public AHUD
{
	GENERATED_BODY()
public:
	virtual void BeginPlay() override;
	virtual void EndPlay(const EEndPlayReason::Type Reason) override;

private:
	TSharedPtr<SZwScreen> Screen;
};
