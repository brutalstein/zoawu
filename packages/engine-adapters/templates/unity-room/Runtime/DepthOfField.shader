// What a real lens leaves out of focus: every pixel is the average of a disc as large as its circle of
// confusion, or as that of something soft in front of it. A sharp neighbor adds nothing to a disc.
Shader "Hidden/Zoawu/DepthOfField"
{
    Properties { _MainTex ("Picture", 2D) = "white" {} }
    SubShader
    {
        Cull Off ZWrite Off ZTest Always
        Pass
        {
            CGPROGRAM
            #pragma vertex vert_img
            #pragma fragment frag
            #pragma target 3.5
            #include "UnityCG.cginc"

            sampler2D _MainTex;
            float4 _MainTex_TexelSize;
            UNITY_DECLARE_DEPTH_TEXTURE(_CameraDepthTexture);
            float _Focus, _Blur, _Softest;

            static const float GoldenAngle = 2.39996323;

            float depthAt(float2 uv)
            {
                #if UNITY_UV_STARTS_AT_TOP
                if (_MainTex_TexelSize.y < 0) uv.y = 1 - uv.y;
                #endif
                return LinearEyeDepth(SAMPLE_DEPTH_TEXTURE_LOD(_CameraDepthTexture, float4(uv, 0, 0)));
            }

            // Radius in pixels.
            float softness(float depth)
            {
                return min(_Blur * abs(depth - _Focus) / depth, _Softest);
            }

            float2 onDisc(int i, int count, float radius)
            {
                float turn = i * GoldenAngle;
                return float2(cos(turn), sin(turn)) * sqrt((i + 0.5) / count) * radius * abs(_MainTex_TexelSize.xy);
            }

            fixed4 frag(v2f_img i) : SV_Target
            {
                float4 color = tex2Dlod(_MainTex, float4(i.uv, 0, 0));
                // Even infinity is sharp: the view while playing.
                if (_Blur < 0.5) return color;
                float depth = depthAt(i.uv);
                float reach = softness(depth);
                for (int n = 0; n < 12; n++)
                {
                    float near = depthAt(i.uv + onDisc(n, 12, _Softest));
                    if (near < depth) reach = max(reach, softness(near));
                }
                if (reach < 0.5) return color;

                float own = softness(depth);
                float3 sum = color.rgb;
                float count = 1;
                for (int k = 0; k < 48; k++)
                {
                    float2 offset = onDisc(k, 48, reach);
                    float there = depthAt(i.uv + offset);
                    // Something behind cannot spread over what is in front of it.
                    float size = there > depth ? min(softness(there), own) : softness(there);
                    float away = length(offset / _MainTex_TexelSize.xy);
                    float weight = smoothstep(away - 0.75, away + 0.75, size);
                    sum += tex2Dlod(_MainTex, float4(i.uv + offset, 0, 0)).rgb * weight;
                    count += weight;
                }
                return float4(sum / count, color.a);
            }
            ENDCG
        }
    }
}
