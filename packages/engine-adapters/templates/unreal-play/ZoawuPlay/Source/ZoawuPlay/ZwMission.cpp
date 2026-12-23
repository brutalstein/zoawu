#include "ZwMission.h"
#include "JsonObjectConverter.h"
#include "Misc/FileHelper.h"
#include "Modules/ModuleManager.h"

IMPLEMENT_MODULE(FDefaultModuleImpl, ZoawuPlay)

bool FZwZone::Holds(const FVector& Point) const
{
	const FVector Local = FRotator(0, -Yaw, 0).RotateVector(Point - At);
	return FMath::Abs(Local.X) <= Size.X / 2 && FMath::Abs(Local.Y) <= Size.Y / 2 && Local.Z >= -80 && Local.Z <= Size.Z;
}

TSharedPtr<FZwMission> FZwMission::Read(const FString& File, FString& Problem)
{
	FString Text;
	if (!FFileHelper::LoadFileToString(Text, *File))
	{
		Problem = FString::Printf(TEXT("There is no mission at %s"), *File);
		return nullptr;
	}
	TSharedPtr<FZwMission> Mission = MakeShared<FZwMission>();
	FText Reason;
	if (!FJsonObjectConverter::JsonObjectStringToUStruct(Text, Mission.Get(), 0, 0, false, &Reason))
	{
		Problem = Reason.ToString();
		return nullptr;
	}
	return Mission;
}
