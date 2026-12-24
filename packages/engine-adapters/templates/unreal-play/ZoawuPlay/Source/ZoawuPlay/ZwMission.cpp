#include "ZwMission.h"
#include "JsonObjectConverter.h"
#include "Misc/FileHelper.h"
#include "Modules/ModuleManager.h"
#if WITH_EDITOR
#include "HAL/FileManager.h"
#include "Internationalization/Regex.h"
#include "Misc/PackageName.h"
#include "Misc/Paths.h"
#include "UObject/ICookInfo.h"
#endif

class FZwModule : public FDefaultModuleImpl
{
#if WITH_EDITOR
	/** A mission names its assets in words, which the cook cannot follow: a packed game would have nobody and nothing in it. */
	virtual void StartupModule() override
	{
		Cook = UE::Cook::FDelegates::ModifyCook.AddLambda([](UE::Cook::ICookInfo&, TArray<UE::Cook::FPackageCookRule>& Rules)
		{
			const FString Folder = FPaths::ProjectContentDir() / TEXT("Zoawu/Play");
			TArray<FString> Files;
			IFileManager::Get().FindFiles(Files, *(Folder / TEXT("*.json")), true, false);
			TSet<FName> Named;
			for (const FString& File : Files)
			{
				FString Text;
				if (!FFileHelper::LoadFileToString(Text, *(Folder / File))) continue;
				FRegexMatcher Asset(FRegexPattern(TEXT("\"(/[A-Za-z]\\w*/[^\"\\s]+)\"")), Text);
				while (Asset.FindNext())
				{
					const FString Package = FPackageName::ObjectPathToPackageName(Asset.GetCaptureGroup(1));
					if (FPackageName::IsValidLongPackageName(Package) && FPackageName::DoesPackageExist(Package)) Named.Add(*Package);
				}
			}
			// The fallback body and door, and the dye for what is worn.
			for (const TCHAR* Package : { TEXT("/Game/Characters/Mannequins/Meshes/SKM_Manny_Simple"), TEXT("/Engine/BasicShapes/Cube"), TEXT("/Engine/BasicShapes/BasicShapeMaterial") })
				if (FPackageName::DoesPackageExist(Package)) Named.Add(Package);
			for (const FName Package : Named) Rules.Add({ Package, TEXT("ZoawuPlay"), UE::Cook::EPackageCookRule::AddToCook });
			UE_LOG(LogTemp, Display, TEXT("ZoawuPlay cooks %d assets for %d missions"), Named.Num(), Files.Num());
		});
	}
	virtual void ShutdownModule() override { UE::Cook::FDelegates::ModifyCook.Remove(Cook); }
	FDelegateHandle Cook;
#endif
};
IMPLEMENT_MODULE(FZwModule, ZoawuPlay)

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
