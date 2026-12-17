using System;
using System.IO;
using System.Text;

namespace Adapter
{
    /// <summary>
    /// stdin/stdout adapter for the conformance runner.
    ///
    /// One line in, one line out. A line is an optional mode word then space
    /// separated hex code points:
    ///
    ///   shape      0644 0627        -> FEFB
    ///   render-rtl 0645 0631 0628   -> shaped and reordered for an RTL paragraph
    ///   render-ltr 0061 0628        -> shaped and reordered for an LTR paragraph
    ///
    /// Print UNSUPPORTED for a mode the library cannot do.
    /// </summary>
    public static class Program
    {
        public static int Main()
        {
            var output = new StringBuilder();
            string line;
            var stdin = new StreamReader(Console.OpenStandardInput(), Encoding.UTF8);
            while ((line = stdin.ReadLine()) != null)
            {
                line = line.Trim();
                if (line.Length == 0) continue;
                string mode = "shape";
                var parts = line.Split(' ', StringSplitOptions.RemoveEmptyEntries);
                int start = 0;
                if (parts.Length > 0 && parts[0] == "shape" || parts[0] == "render-rtl" || parts[0] == "render-ltr")
                {
                    mode = parts[0];
                    start = 1;
                }

                var text = new StringBuilder();
                for (int i = start; i < parts.Length; i++)
                    text.Append((char)Convert.ToInt32(parts[i], 16));

                string result;
                try
                {
                    result = Shaper.Shape(text.ToString(), mode);
                }
                catch (NotSupportedException)
                {
                    Console.WriteLine("UNSUPPORTED");
                    continue;
                }

                var hex = new StringBuilder();
                foreach (var c in result)
                {
                    if (hex.Length > 0) hex.Append(' ');
                    hex.Append(((int)c).ToString("X4"));
                }
                Console.WriteLine(hex.ToString());
            }
            return 0;
        }
    }
}
