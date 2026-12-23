using UnrealBuildTool;

public class ZoawuPlay : ModuleRules
{
	public ZoawuPlay(ReadOnlyTargetRules Target) : base(Target)
	{
		PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
		PublicDependencyModuleNames.AddRange(new[] { "Core", "CoreUObject", "Engine", "InputCore", "EnhancedInput", "AIModule", "NavigationSystem", "Json", "JsonUtilities", "Slate", "SlateCore", "PhysicsCore", "AnimationCore", "RenderCore", "RHI", "AnimGraphRuntime", "MetaHumanCharacterPalette" });
	}
}
