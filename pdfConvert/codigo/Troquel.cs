// Troquel 100x150: recorta el troquel de Correo Argentino de la hoja A4 y lo deja
// en una página de 100x150 mm. No convierte nada a imagen: el contenido del PDF
// queda tal cual (vectorial) y solo cambia qué parte de la hoja se ve.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using PdfSharp.Drawing;
using PdfSharp.Pdf;
using PdfSharp.Pdf.IO;

[assembly: AssemblyTitle("Troquel 100x150")]
[assembly: AssemblyVersion("1.0.0.0")]

static class Programa
{
    [STAThread]
    static int Main(string[] args)
    {
        // PdfSharp viaja adentro del .exe.
        AppDomain.CurrentDomain.AssemblyResolve += delegate(object s, ResolveEventArgs e)
        {
            if (!e.Name.StartsWith("PdfSharp,")) return null;
            using (Stream r = Assembly.GetExecutingAssembly().GetManifestResourceStream("PdfSharp.dll"))
            {
                byte[] b = new byte[r.Length];
                int leido = 0;
                while (leido < b.Length) leido += r.Read(b, leido, b.Length - leido);
                return Assembly.Load(b);
            }
        };
        return Iniciar(args);
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    static int Iniciar(string[] args)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);

        // Para pruebas: convierte sin abrir el resultado ni mostrar ventanas.
        if (args.Length == 2 && args[0] == "/silencioso")
        {
            try { Conversor.Convertir(args[1]); return 0; }
            catch (Exception) { return 1; }
        }

        // PDF soltado sobre el ícono, o "Abrir con": convierte, abre y termina.
        if (args.Length > 0)
        {
            int fallas = 0;
            foreach (string a in args)
            {
                string error = Conversor.ConvertirYAbrir(a);
                if (error == null) continue;
                fallas++;
                MessageBox.Show(Path.GetFileName(a) + "\n\n" + error, "Troquel 100x150",
                    MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
            return fallas == 0 ? 0 : 1;
        }

        Application.Run(new Ventana());
        return 0;
    }
}

class ErrorTroquel : Exception { public ErrorTroquel(string m) : base(m) { } }

static class Conversor
{
    public const string Sufijo = " 100x150";
    const double Mm = 72.0 / 25.4;
    const double AnchoHoja = 100 * Mm, AltoHoja = 150 * Mm, Margen = 2 * Mm;

    public static string ConvertirYAbrir(string origen)
    {
        try
        {
            Process.Start(Convertir(origen));
            return null;
        }
        catch (ErrorTroquel e) { return e.Message; }
        catch (PdfReaderException) { return "El archivo está protegido o no es un PDF válido."; }
        catch (Exception e) { return "No se pudo convertir: " + e.Message; }
    }

    public static string Convertir(string origen)
    {
        if (!origen.EndsWith(".pdf", StringComparison.OrdinalIgnoreCase))
            throw new ErrorTroquel("El archivo no es un PDF.");
        if (Path.GetFileNameWithoutExtension(origen).EndsWith(Sufijo))
            throw new ErrorTroquel("Este PDF ya está en 100x150.");

        PdfDocument salida = new PdfDocument();
        using (MemoryStream datos = new MemoryStream(File.ReadAllBytes(origen)))
        using (PdfDocument entrada = PdfReader.Open(datos, PdfDocumentOpenMode.Import))
        {
            foreach (PdfPage pagina in entrada.Pages)
                foreach (Caja zona in new Analizador(pagina).BuscarTroqueles())
                    AgregarEtiqueta(salida, pagina, zona);

            if (salida.PageCount == 0)
                throw new ErrorTroquel("No encontré ningún troquel de Correo Argentino en este PDF.");
            return Guardar(salida, origen);
        }
    }

    static void AgregarEtiqueta(PdfDocument salida, PdfPage pagina, Caja z)
    {
        // Tamaño original siempre que entre; solo se achica si no queda otra.
        double escala = Math.Min(1, Math.Min((AnchoHoja - 2 * Margen) / z.Ancho, (AltoHoja - 2 * Margen) / z.Alto));
        double x = (AnchoHoja - z.Ancho * escala) / 2 - z.X1 * escala;
        double y = (AltoHoja - z.Alto * escala) / 2 - z.Y1 * escala;

        PdfPage p = salida.AddPage(pagina);
        foreach (string k in new[] { "/CropBox", "/BleedBox", "/TrimBox", "/ArtBox", "/Annots", "/Rotate" })
            p.Elements.Remove(k);
        p.Orientation = PdfSharp.PageOrientation.Portrait;
        p.MediaBox = new PdfRectangle(new XPoint(0, 0), new XPoint(AnchoHoja, AltoHoja));

        string antes = string.Format(CultureInfo.InvariantCulture,
            "q {0:0.######} 0 0 {0:0.######} {1:0.######} {2:0.######} cm {3:0.######} {4:0.######} {5:0.######} {6:0.######} re W n\n",
            escala, x, y, z.X1 - 0.5, z.Y1 - 0.5, z.Ancho + 1, z.Alto + 1);
        p.Contents.PrependContent().CreateStream(Encoding.ASCII.GetBytes(antes));
        p.Contents.AppendContent().CreateStream(Encoding.ASCII.GetBytes("\nQ\n"));
    }

    static string Guardar(PdfDocument doc, string origen)
    {
        byte[] bytes;
        using (MemoryStream m = new MemoryStream()) { doc.Save(m, false); bytes = m.ToArray(); }

        string baseNombre = Path.Combine(Path.GetDirectoryName(Path.GetFullPath(origen)),
            Path.GetFileNameWithoutExtension(origen));
        // Si el anterior quedó abierto en un programa que lo bloquea, usa otro nombre.
        for (int i = 1; ; i++)
        {
            string destino = baseNombre + (i == 1 ? "" : " (" + i + ")") + Sufijo + ".pdf";
            try { File.WriteAllBytes(destino, bytes); return destino; }
            catch (IOException) { if (i == 9) throw; }
        }
    }
}

struct Caja
{
    public double X1, Y1, X2, Y2;
    public double Ancho { get { return X2 - X1; } }
    public double Alto { get { return Y2 - Y1; } }

    public static Caja De(Matriz m, double x, double y, double w, double h)
    {
        Caja c = new Caja { X1 = 1e9, Y1 = 1e9, X2 = -1e9, Y2 = -1e9 };
        c.Sumar(m, x, y); c.Sumar(m, x + w, y); c.Sumar(m, x, y + h); c.Sumar(m, x + w, y + h);
        return c;
    }

    public void Sumar(Matriz m, double x, double y)
    {
        double px = m.A * x + m.C * y + m.E, py = m.B * x + m.D * y + m.F;
        X1 = Math.Min(X1, px); X2 = Math.Max(X2, px);
        Y1 = Math.Min(Y1, py); Y2 = Math.Max(Y2, py);
    }

    public bool Dentro(Caja o)
    {
        return X1 >= o.X1 - 1 && X2 <= o.X2 + 1 && Y1 >= o.Y1 - 1 && Y2 <= o.Y2 + 1;
    }

    public bool Igual(Caja o)
    {
        return Math.Abs(X1 - o.X1) < 2 && Math.Abs(X2 - o.X2) < 2 && Math.Abs(Y1 - o.Y1) < 2 && Math.Abs(Y2 - o.Y2) < 2;
    }
}

struct Matriz
{
    public double A, B, C, D, E, F;
    public Matriz(double a, double b, double c, double d, double e, double f) { A = a; B = b; C = c; D = d; E = e; F = f; }
    public static readonly Matriz Identidad = new Matriz(1, 0, 0, 1, 0, 0);

    // Primero esta matriz, después n.
    public Matriz Por(Matriz n)
    {
        return new Matriz(A * n.A + B * n.C, A * n.B + B * n.D, C * n.A + D * n.C, C * n.B + D * n.D,
            E * n.A + F * n.C + n.E, E * n.B + F * n.D + n.F);
    }
}

// Recorre las instrucciones de dibujo de la página y anota dónde cae cada cosa.
class Analizador
{
    readonly List<Caja> recuadros = new List<Caja>();   // rectángulos
    readonly List<Caja> elementos = new List<Caja>();   // todo lo dibujado

    public Analizador(PdfPage pagina)
    {
        Recorrer(Contenido(pagina), pagina.Elements.GetDictionary("/Resources") ?? pagina.Resources, Matriz.Identidad, 0);
    }

    public List<Caja> BuscarTroqueles()
    {
        // El marco: un rectángulo vertical grande que contiene varias cosas.
        List<Caja> marcos = new List<Caja>();
        foreach (Caja r in recuadros)
        {
            if (r.Ancho < 150 || r.Alto < r.Ancho * 1.2 || r.Alto > r.Ancho * 2.6) continue;
            if (marcos.Exists(delegate(Caja m) { return r.Igual(m) || r.Dentro(m); })) continue;
            if (elementos.FindAll(delegate(Caja e) { return e.Dentro(r) && !e.Igual(r); }).Count < 10) continue;
            marcos.RemoveAll(delegate(Caja m) { return m.Dentro(r); });
            marcos.Add(r);
        }
        // Si hay varios en la hoja: de arriba hacia abajo y de izquierda a derecha.
        marcos.Sort(delegate(Caja a, Caja b)
        {
            return Math.Abs(a.Y2 - b.Y2) > 5 ? b.Y2.CompareTo(a.Y2) : a.X1.CompareTo(b.X1);
        });
        return marcos.ConvertAll<Caja>(QuitarPieVacio);
    }

    // El troquel termina con un recuadro que suele venir vacío. Si está vacío se
    // corta en la última línea divisoria; si trae algo, se conserva entero.
    Caja QuitarPieVacio(Caja marco)
    {
        double contenido = marco.Y2;
        List<double> divisorias = new List<double>();
        foreach (Caja e in elementos)
        {
            if (!e.Dentro(marco) || e.Igual(marco)) continue;
            if (e.Ancho > marco.Ancho * 0.95 && e.Alto < 2) divisorias.Add(e.Y1);
            else contenido = Math.Min(contenido, e.Y1);
        }
        double corte = marco.Y1;
        foreach (double d in divisorias)
            if (d <= contenido && d > corte) corte = d;
        marco.Y1 = corte;
        return marco;
    }

    static byte[] Contenido(PdfPage pagina)
    {
        MemoryStream m = new MemoryStream();
        PdfItem c = pagina.Elements.GetObject("/Contents");
        PdfArray lista = c as PdfArray;
        if (lista == null) Agregar(m, c as PdfDictionary);
        else for (int i = 0; i < lista.Elements.Count; i++) Agregar(m, lista.Elements.GetObject(i) as PdfDictionary);
        return m.ToArray();
    }

    static void Agregar(MemoryStream m, PdfDictionary d)
    {
        if (d == null || d.Stream == null) return;
        byte[] b = d.Stream.UnfilteredValue;
        m.Write(b, 0, b.Length);
        m.WriteByte(10);
    }

    class Estado { public Matriz M; public double Letra; }

    void Recorrer(byte[] datos, PdfDictionary recursos, Matriz inicial, int nivel)
    {
        Lector lector = new Lector(datos);
        Stack<Estado> pila = new Stack<Estado>();
        Estado g = new Estado { M = inicial };
        List<object> o = new List<object>();
        List<Caja> camino = new List<Caja>(), rects = new List<Caja>();
        Matriz linea = Matriz.Identidad;
        double interlineado = 0, ax = 0, ay = 0;

        for (string op; (op = lector.Siguiente(o)) != null; o.Clear())
        {
            switch (op)
            {
                case "q": pila.Push(new Estado { M = g.M, Letra = g.Letra }); break;
                case "Q": if (pila.Count > 0) g = pila.Pop(); break;
                case "cm": g.M = M(o).Por(g.M); break;

                case "re":
                    Caja r = Caja.De(g.M, N(o, 0), N(o, 1), N(o, 2), N(o, 3));
                    rects.Add(r); camino.Add(r); break;
                case "m": ax = N(o, 0); ay = N(o, 1); break;
                case "l": case "c": case "v": case "y":
                    Caja t = Caja.De(g.M, ax, ay, 0, 0);
                    for (int i = 0; i + 1 < o.Count; i += 2) t.Sumar(g.M, N(o, i), N(o, i + 1));
                    ax = N(o, o.Count - 2); ay = N(o, o.Count - 1);
                    camino.Add(t); break;
                case "S": case "s": case "f": case "F": case "f*":
                case "B": case "B*": case "b": case "b*":
                    recuadros.AddRange(rects); elementos.AddRange(camino);
                    rects.Clear(); camino.Clear(); break;
                case "n": rects.Clear(); camino.Clear(); break;

                case "BT": linea = Matriz.Identidad; break;
                case "Tf": g.Letra = N(o, 1); break;
                case "TL": interlineado = N(o, 0); break;
                case "Tm": linea = M(o); break;
                case "Td": linea = new Matriz(1, 0, 0, 1, N(o, 0), N(o, 1)).Por(linea); break;
                case "TD": interlineado = -N(o, 1); goto case "Td";
                case "T*": linea = new Matriz(1, 0, 0, 1, 0, -interlineado).Por(linea); break;
                case "'": case "\"":
                    linea = new Matriz(1, 0, 0, 1, 0, -interlineado).Por(linea); goto case "Tj";
                case "Tj": case "TJ":
                    if (lector.HuboTexto)
                        elementos.Add(Caja.De(linea.Por(g.M), 0, -0.2 * g.Letra, 0, 0.9 * g.Letra));
                    break;

                case "Do": Objeto(o, recursos, g.M, nivel); break;
            }
        }
    }

    void Objeto(List<object> o, PdfDictionary recursos, Matriz m, int nivel)
    {
        PdfDictionary xs = recursos == null ? null : recursos.Elements.GetDictionary("/XObject");
        PdfDictionary x = xs == null || o.Count == 0 ? null : xs.Elements.GetDictionary(o[0] as string);
        if (x == null) return;
        if (x.Elements.GetName("/Subtype") != "/Form") { elementos.Add(Caja.De(m, 0, 0, 1, 1)); return; }
        if (nivel > 8 || x.Stream == null) return;
        PdfArray a = x.Elements.GetArray("/Matrix");
        if (a != null && a.Elements.Count == 6)
            m = new Matriz(a.Elements.GetReal(0), a.Elements.GetReal(1), a.Elements.GetReal(2),
                a.Elements.GetReal(3), a.Elements.GetReal(4), a.Elements.GetReal(5)).Por(m);
        Recorrer(x.Stream.UnfilteredValue, x.Elements.GetDictionary("/Resources") ?? recursos, m, nivel + 1);
    }

    static double N(List<object> o, int i) { return i >= 0 && i < o.Count && o[i] is double ? (double)o[i] : 0; }
    static Matriz M(List<object> o) { return new Matriz(N(o, 0), N(o, 1), N(o, 2), N(o, 3), N(o, 4), N(o, 5)); }
}

// Separa el contenido del PDF en instrucciones.
class Lector
{
    readonly byte[] b;
    int p;
    public bool HuboTexto;   // la última instrucción traía letras, no solo espacios

    public Lector(byte[] datos) { b = datos; }

    static bool Blanco(byte c) { return c == 32 || c == 10 || c == 13 || c == 9 || c == 0 || c == 12; }
    static bool Corte(byte c) { return Blanco(c) || "()<>[]{}/%".IndexOf((char)c) >= 0; }

    public string Siguiente(List<object> operandos)
    {
        HuboTexto = false;
        while (p < b.Length)
        {
            byte c = b[p];
            if (Blanco(c) || c == '[' || c == ']' || c == '{' || c == '}' || c == ')' || c == '>') { p++; continue; }
            if (c == '%') { while (p < b.Length && b[p] != 10 && b[p] != 13) p++; continue; }
            if (c == '(') { Cadena(); continue; }
            if (c == '<')
            {
                p++;
                if (p < b.Length && b[p] == '<') { p++; continue; }
                for (; p < b.Length && b[p] != '>'; p++) if (!Blanco(b[p]) && b[p] != '0') HuboTexto = true;
                continue;
            }
            int ini = p++;
            while (p < b.Length && !Corte(b[p])) p++;
            string s = Encoding.ASCII.GetString(b, ini, p - ini);
            double n;
            if (c == '/') operandos.Add(s);
            else if (double.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out n)) operandos.Add(n);
            else
            {
                if (s == "ID") SaltarImagen();
                return s;
            }
        }
        return null;
    }

    void Cadena()
    {
        int nivel = 0;
        for (; p < b.Length; p++)
        {
            byte c = b[p];
            if (c == '\\') { p++; HuboTexto = true; }
            else if (c == '(') { if (nivel++ > 0) HuboTexto = true; }
            else if (c == ')') { if (--nivel == 0) { p++; return; } }
            else if (!Blanco(c) && c != 0xA0) HuboTexto = true;
        }
    }

    void SaltarImagen()
    {
        for (; p + 3 < b.Length; p++)
            if (Blanco(b[p]) && b[p + 1] == 'E' && b[p + 2] == 'I' && Blanco(b[p + 3])) { p += 3; return; }
        p = b.Length;
    }
}

class Ventana : Form
{
    static readonly Color Azul = Color.FromArgb(0, 74, 173), Gris = Color.FromArgb(90, 98, 110);
    readonly Label zona = new Label(), estado = new Label();
    readonly CheckBox auto = new CheckBox();
    FileSystemWatcher vigia;
    readonly Dictionary<string, DateTime> hechos = new Dictionary<string, DateTime>(StringComparer.OrdinalIgnoreCase);
    bool encima;

    public Ventana()
    {
        Text = "Troquel 100x150";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        Font = new Font("Segoe UI", 10f);
        AutoScaleDimensions = new SizeF(96, 96);
        AutoScaleMode = AutoScaleMode.Dpi;
        ClientSize = new Size(440, 330);
        FormBorderStyle = FormBorderStyle.FixedSingle;
        MaximizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.White;
        AllowDrop = true;

        zona.SetBounds(20, 20, 400, 200);
        zona.Text = "Soltá acá el PDF del Correo\n\no hacé clic para elegirlo";
        zona.Font = new Font("Segoe UI Semibold", 13f);
        zona.ForeColor = Azul;
        zona.TextAlign = ContentAlignment.MiddleCenter;
        zona.Cursor = Cursors.Hand;
        zona.Click += delegate { Elegir(); };
        zona.Paint += delegate(object s, PaintEventArgs e)
        {
            using (Pen l = new Pen(Azul, encima ? 4 : 2))
            {
                l.DashStyle = System.Drawing.Drawing2D.DashStyle.Dash;
                e.Graphics.DrawRectangle(l, 2, 2, zona.Width - 5, zona.Height - 5);
            }
        };

        auto.SetBounds(20, 232, 400, 26);
        auto.Text = "Convertir solo al descargar del Correo (con esta ventana abierta)";
        auto.Font = new Font("Segoe UI", 9f);
        auto.Checked = true;
        auto.CheckedChanged += delegate { if (vigia != null) vigia.EnableRaisingEvents = auto.Checked; };

        estado.SetBounds(20, 264, 400, 54);
        estado.ForeColor = Gris;
        estado.Text = "Listo para usar.";

        Controls.AddRange(new Control[] { zona, auto, estado });

        DragEnter += delegate(object s, DragEventArgs e)
        {
            if (!e.Data.GetDataPresent(DataFormats.FileDrop)) return;
            e.Effect = DragDropEffects.Copy; encima = true; zona.Invalidate();
        };
        DragLeave += delegate { encima = false; zona.Invalidate(); };
        DragDrop += delegate(object s, DragEventArgs e)
        {
            encima = false; zona.Invalidate();
            string[] archivos = (string[])e.Data.GetData(DataFormats.FileDrop);
            // Fuera del evento, para no dejar trabado al programa desde donde se arrastra.
            BeginInvoke((Action)delegate { foreach (string a in archivos) Procesar(a); });
        };
        Load += delegate { Vigilar(); };
    }

    void Elegir()
    {
        using (OpenFileDialog d = new OpenFileDialog { Filter = "PDF|*.pdf", Multiselect = true, InitialDirectory = Descargas() })
            if (d.ShowDialog(this) == DialogResult.OK)
                foreach (string a in d.FileNames) Procesar(a);
    }

    void Procesar(string archivo)
    {
        string error = Conversor.ConvertirYAbrir(archivo);
        estado.ForeColor = error == null ? Color.FromArgb(0, 120, 60) : Color.FromArgb(180, 30, 30);
        estado.Text = error == null ? "✔ Listo: " + Path.GetFileNameWithoutExtension(archivo) + Conversor.Sufijo + ".pdf" : error;
    }

    void Vigilar()
    {
        try
        {
            vigia = new FileSystemWatcher(Descargas(), "*.pdf");
            vigia.NotifyFilter = NotifyFilters.FileName;
            vigia.SynchronizingObject = this;
            // El navegador baja con un nombre temporal y al terminar lo renombra.
            vigia.Renamed += delegate(object s, RenamedEventArgs e) { Descargado(e.FullPath); };
            vigia.Created += delegate(object s, FileSystemEventArgs e) { Descargado(e.FullPath); };
            vigia.EnableRaisingEvents = auto.Checked;
        }
        catch (Exception) { vigia = null; auto.Checked = false; auto.Enabled = false; }
    }

    void Descargado(string archivo)
    {
        string nombre = Path.GetFileNameWithoutExtension(archivo);
        if (!nombre.StartsWith("_storage_app_pdfs_", StringComparison.OrdinalIgnoreCase) || nombre.EndsWith(Conversor.Sufijo)) return;
        int intentos = 0;
        System.Windows.Forms.Timer t = new System.Windows.Forms.Timer { Interval = 150 };
        t.Tick += delegate
        {
            // Espera a que el navegador termine de escribir el archivo.
            try { using (FileStream f = new FileStream(archivo, FileMode.Open, FileAccess.Read, FileShare.Read)) if (f.Length == 0) throw new IOException(); }
            catch (Exception) { if (++intentos > 60) t.Dispose(); return; }
            t.Dispose();
            DateTime fecha = File.GetLastWriteTimeUtc(archivo), previa;
            if (hechos.TryGetValue(archivo, out previa) && previa == fecha) return;
            hechos[archivo] = fecha;
            Procesar(archivo);
        };
        t.Start();
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
    static extern void SHGetKnownFolderPath([MarshalAs(UnmanagedType.LPStruct)] Guid id, uint f, IntPtr t, out IntPtr ruta);

    static string Descargas()
    {
        try
        {
            IntPtr r;
            SHGetKnownFolderPath(new Guid("374DE290-123F-4565-9164-39C4925E467B"), 0, IntPtr.Zero, out r);
            string s = Marshal.PtrToStringUni(r);
            Marshal.FreeCoTaskMem(r);
            return s;
        }
        catch (Exception) { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads"); }
    }
}
