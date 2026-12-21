using System.IO;
using System.Linq;
using UnityEditor;
using UnityEditor.Build;

namespace Zoawu.Editor
{
    /// <summary>Tools the project is made with stay out of the game a player gets.</summary>
    internal sealed class ShippedAssemblies : IFilterBuildAssemblies
    {
        private static readonly string[] ToolsOnly = { "MCPForUnity.Runtime", "glTFast.Documentation.Examples" };

        public int callbackOrder => 0;

        public string[] OnFilterAssemblies(BuildOptions options, string[] assemblies) =>
            assemblies.Where(file => !ToolsOnly.Contains(Path.GetFileNameWithoutExtension(file))).ToArray();
    }
}
