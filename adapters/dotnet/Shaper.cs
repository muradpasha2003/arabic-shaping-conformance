using System;

namespace Adapter
{
    /// <summary>
    /// The only file you edit. Shape() takes logical-order text and returns the
    /// library's output for that mode.
    ///
    /// RTLTMPro, for example. Its FixRTL returns display order, so it answers
    /// render-rtl directly and reverses back to logical order for shape:
    ///
    ///   public static string Shape(string text, string mode)
    ///   {
    ///       var output = new RTLTMPro.FastStringBuilder(2048);
    ///       RTLTMPro.RTLSupport.FixRTL(text, output, farsi: false, fixTextTags: false, preserveNumbers: true);
    ///       var visual = output.ToString();
    ///       if (mode == "render-rtl") return visual;
    ///       if (mode == "shape") return Reverse(visual);
    ///       throw new NotSupportedException(mode);
    ///   }
    /// </summary>
    public static class Shaper
    {
        public static string Shape(string text, string mode)
        {
            throw new NotImplementedException("edit Shaper.Shape to call your library");
        }
    }
}
