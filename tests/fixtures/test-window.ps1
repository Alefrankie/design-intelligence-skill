# A small window with known behaviour, used to test dis-capture (compiled C#, so its animation runs at full rate):
#   a  -> a panel grows over 300 ms with ease-out (animated)   c -> the panel jumps to full width at once (cut)
#   p  -> a popup appears flush against the right edge (cut overlay)   Tab -> focus moves between two buttons
Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Drawing;
using System.Windows.Forms;

public class DisTestForm : Form {
  Panel bar = new Panel(), popup = new Panel();
  Button one = new Button(), two = new Button();
  Timer timer = new Timer();
  Stopwatch clock = new Stopwatch();

  public DisTestForm() {
    Text = "dis-test-window"; Width = 640; Height = 420; StartPosition = FormStartPosition.Manual; Left = 80; Top = 80;
    KeyPreview = true; BackColor = Color.FromArgb(20, 20, 24); DoubleBuffered = true;
    bar.BackColor = Color.FromArgb(245, 158, 11); bar.SetBounds(20, 200, 10, 60);
    popup.BackColor = Color.FromArgb(230, 230, 230); popup.Size = new Size(200, 120); popup.Top = 90; popup.Visible = false;
    foreach (var b in new[] { one, two }) {
      b.FlatStyle = FlatStyle.Flat; b.BackColor = Color.White; b.Size = new Size(120, 40); b.Top = 20;
      var me = b; b.GotFocus += (s, e) => { one.BackColor = two.BackColor = Color.White; me.BackColor = Color.FromArgb(59, 130, 246); };
    }
    one.Text = "One"; one.Left = 20; two.Text = "Two"; two.Left = 160;
    Controls.AddRange(new Control[] { bar, popup, one, two });
    timer.Interval = 10;
    timer.Tick += (s, e) => {
      double k = Math.Min(1, clock.ElapsedMilliseconds / 300.0);
      bar.Width = (int)(10 + 580 * (1 - Math.Pow(1 - k, 3)));
      bar.Refresh();
      if (k >= 1) timer.Stop();
    };
    KeyPress += (s, e) => {
      if (e.KeyChar == 'a') { bar.Width = 10; clock.Restart(); timer.Start(); }
      if (e.KeyChar == 'c') { bar.Width = 590; }
      if (e.KeyChar == 'p') { popup.Left = ClientSize.Width - popup.Width; popup.Visible = true; popup.BringToFront(); }
    };
  }
}
'@
[System.Windows.Forms.Application]::EnableVisualStyles()
[System.Windows.Forms.Application]::Run((New-Object DisTestForm))
