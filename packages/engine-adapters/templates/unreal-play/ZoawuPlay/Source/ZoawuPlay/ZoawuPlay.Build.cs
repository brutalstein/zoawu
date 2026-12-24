using UnrealBuildTool;

public class ZoawuPlay : ModuleRules
{
	public ZoawuPlay(ReadOnlyTargetRules Target) : base(Target)
	{
		PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
		PublicDependencyModuleNames.AddRange(new[] { "Core", "CoreUObject", "Engine", "InputCore", "AIModule", "NavigationSystem", "Json", "JsonUtilities", "Slate", "SlateCore", "PhysicsCore", "AudioExtensions", "AnimationCore", "RenderCore", "RHI", "AnimGraphRuntime", "MetaHumanCharacterPalette" });
	}
}
