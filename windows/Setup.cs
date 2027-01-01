using System;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Diagnostics;
using System.Drawing;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using System.Windows.Forms;
[assembly:AssemblyVersion(ReleaseInfo.AssemblyVersion)]
[assembly:AssemblyProduct("Pocket Node Setup")]
class Setup {
 internal static List<PackageItem> Verify(ZipArchive zip,out byte[] manifest){
  var entry=zip.GetEntry(ReleaseInfo.ManifestName);
  if(entry==null||entry.Length>65536)throw new IOException("Missing or invalid manifest.");
  using(var input=entry.Open())using(var output=new MemoryStream()){input.CopyTo(output);manifest=output.ToArray();}
  var items=InstallSupport.ReadManifest(new MemoryStream(manifest));
  if(zip.Entries.Count!=items.Count+1)throw new IOException("Unexpected package contents.");
  foreach(var item in items){
   entry=zip.GetEntry(item.Name);
   if(entry==null||entry.Length!=item.Size)throw new IOException("Missing or damaged: "+item.Name);
   using(var input=entry.Open())if(InstallSupport.Hash(input)!=item.Hash)throw new IOException("Integrity check failed: "+item.Name);
  }
  return items;
 }
 [STAThread] static void Main(string[] args){
  bool verify=args.Length==1&&args[0]=="--verify";
  if(verify){
   try{
    using(var resource=Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip"))
    using(var zip=new ZipArchive(resource,ZipArchiveMode.Read)){
     byte[] manifest;Verify(zip,out manifest);
    }
   }catch{Environment.ExitCode=1;}
   return;
  }
  Application.EnableVisualStyles();
  Application.SetCompatibleTextRenderingDefault(false);
  Application.Run(new SetupWizard());
 }
}

sealed class SetupWizard : Form {
 readonly Panel header=new Panel(),card=new Panel(),footer=new Panel();
 readonly Label stepBadge=new Label(),titleLabel=new Label(),subLabel=new Label();
 readonly Label bodyTitle=new Label(),bodyText=new Label(),detailText=new Label();
 readonly CheckBox desktopCheck=new CheckBox(),launchCheck=new CheckBox();
 readonly ProgressBar progress=new ProgressBar();
 readonly Button backBtn=new Button(),nextBtn=new Button(),cancelBtn=new Button();
 int step=1;
 bool installing=false,installedOk=false,published=false;

 static readonly Color Bg=Color.FromArgb(16,16,17),PanelBg=Color.FromArgb(24,24,26),Border=Color.FromArgb(48,48,51);
 static readonly Color TextMain=Color.FromArgb(244,244,245),TextMuted=Color.FromArgb(164,164,169),AccentGreen=Color.FromArgb(167,232,191);

 public SetupWizard(){
  Text="Pocket Node "+ReleaseInfo.Version+" Setup";
  ClientSize=new Size(580,430);
  FormBorderStyle=FormBorderStyle.FixedDialog;
  MaximizeBox=false;
  StartPosition=FormStartPosition.CenterScreen;
  BackColor=Bg;ForeColor=TextMain;
  Font=new Font("Segoe UI",9.5f);
  Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);

  header.SetBounds(0,0,580,82);header.BackColor=Color.FromArgb(20,20,22);
  var iconBox=new PictureBox{Bounds=new Rectangle(24,21,40,40),SizeMode=PictureBoxSizeMode.Zoom,Image=Icon.ToBitmap()};
  titleLabel.SetBounds(78,18,360,26);titleLabel.Font=new Font("Segoe UI",13,FontStyle.Bold);titleLabel.ForeColor=TextMain;titleLabel.Text="Pocket Node "+ReleaseInfo.Version;
  subLabel.SetBounds(78,46,360,20);subLabel.ForeColor=TextMuted;subLabel.Text="Developed by Neuradesk · Windows Installer";
  stepBadge.SetBounds(440,26,116,26);stepBadge.TextAlign=ContentAlignment.MiddleRight;stepBadge.ForeColor=AccentGreen;stepBadge.Font=new Font("Segoe UI",9,FontStyle.Bold);
  header.Controls.AddRange(new Control[]{iconBox,titleLabel,subLabel,stepBadge});

  card.SetBounds(24,98,532,254);card.BackColor=PanelBg;
  card.Paint+=(s,e)=>{using(var p=new Pen(Border))e.Graphics.DrawRectangle(p,0,0,card.Width-1,card.Height-1);};

  bodyTitle.SetBounds(22,18,488,28);bodyTitle.Font=new Font("Segoe UI",11.5f,FontStyle.Bold);bodyTitle.ForeColor=TextMain;
  bodyText.SetBounds(22,52,488,88);bodyText.ForeColor=TextMuted;
  detailText.SetBounds(22,144,488,68);detailText.ForeColor=TextMain;detailText.Font=new Font("Consolas",8.75f);

  desktopCheck.SetBounds(22,216,320,24);desktopCheck.Text="Create a Desktop shortcut";desktopCheck.Checked=true;desktopCheck.ForeColor=TextMain;
  launchCheck.SetBounds(22,180,320,24);launchCheck.Text="Launch Pocket Node when Setup finishes";launchCheck.Checked=true;launchCheck.ForeColor=TextMain;launchCheck.Visible=false;
  progress.SetBounds(22,150,488,20);progress.Visible=false;progress.Style=ProgressBarStyle.Continuous;

  card.Controls.AddRange(new Control[]{bodyTitle,bodyText,detailText,desktopCheck,launchCheck,progress});

  footer.SetBounds(0,368,580,62);footer.BackColor=Color.FromArgb(20,20,22);
  backBtn.SetBounds(268,15,92,32);backBtn.Text="< Back";backBtn.FlatStyle=FlatStyle.Flat;backBtn.FlatAppearance.BorderColor=Border;backBtn.BackColor=Color.FromArgb(34,34,38);backBtn.ForeColor=TextMain;
  nextBtn.SetBounds(368,15,98,32);nextBtn.Text="Next >";nextBtn.FlatStyle=FlatStyle.Flat;nextBtn.FlatAppearance.BorderSize=0;nextBtn.BackColor=TextMain;nextBtn.ForeColor=Bg;nextBtn.Font=new Font("Segoe UI",9.5f,FontStyle.Bold);
  cancelBtn.SetBounds(474,15,82,32);cancelBtn.Text="Cancel";cancelBtn.FlatStyle=FlatStyle.Flat;cancelBtn.FlatAppearance.BorderColor=Border;cancelBtn.BackColor=Color.FromArgb(34,34,38);cancelBtn.ForeColor=TextMain;

  backBtn.Click+=(s,e)=>{if(!installing&&step==2)ShowStep(1);};
  nextBtn.Click+=(s,e)=>OnNext();
  cancelBtn.Click+=(s,e)=>{if(!installing)Close();};
  FormClosing+=(s,e)=>{if(installing)e.Cancel=true;};

  footer.Controls.AddRange(new Control[]{backBtn,nextBtn,cancelBtn});
  Controls.AddRange(new Control[]{header,card,footer});
  ShowStep(1);
 }

 void ShowStep(int n){
  step=n;
  desktopCheck.Visible=false;launchCheck.Visible=false;progress.Visible=false;
  backBtn.Visible=(n==2);cancelBtn.Visible=(n<4);cancelBtn.Enabled=!installing;
  if(n==1){
   stepBadge.Text="Step 1 of 4";
   bodyTitle.Text=InstallSupport.Exists(InstallSupport.Target)?"Update or Reinstall Pocket Node":"Welcome to Pocket Node Setup";
   bodyText.Text="This wizard installs Pocket Node "+ReleaseInfo.Version+" for your Windows user account. Existing app versions and shared user data in PocketNode-data are preserved.";
   detailText.ForeColor=TextMain;
   detailText.Text="Install folder:\r\n"+InstallSupport.Target+"\r\n\r\nShared data:\r\n"+Path.Combine(InstallSupport.Home,"PocketNode-data");
   desktopCheck.Visible=true;
   nextBtn.Text="Next >";nextBtn.Enabled=true;
  }else if(n==2){
   stepBadge.Text="Step 2 of 4";
   bodyTitle.Text="System Requirements Check";
   RunChecks();
  }else if(n==3){
   stepBadge.Text="Step 3 of 4";
   bodyTitle.Text="Installing Pocket Node "+ReleaseInfo.Version+"...";
   bodyText.Text="Verifying package integrity (SHA-256) and copying files to your local app folder.";
   detailText.ForeColor=TextMuted;detailText.Text="Preparing installation...";
   progress.Value=0;progress.Visible=true;
   nextBtn.Text="Installing...";nextBtn.Enabled=false;backBtn.Enabled=false;cancelBtn.Enabled=false;
  }else if(n==4){
   stepBadge.Text="Step 4 of 4";
   if(installedOk){
    bodyTitle.Text="Installation Complete";
    bodyText.Text="Pocket Node "+ReleaseInfo.Version+" has been installed cleanly on your PC.\r\n\r\nYou can manage websites, plugins, personal cloud and databases from the dashboard.";
    detailText.ForeColor=AccentGreen;detailText.Text="Installed at: "+InstallSupport.Target;
    launchCheck.Visible=true;
    nextBtn.Text="Finish";nextBtn.Enabled=true;
   }else{
    bodyTitle.Text="Setup Did Not Complete";
    bodyText.ForeColor=Color.FromArgb(255,180,169);
    bodyText.Text="Installation encountered an issue. Review the detail below and retry after resolving it.";
    nextBtn.Text="Close";nextBtn.Enabled=true;
   }
  }
 }

 void RunChecks(){
  var lines=new List<string>();bool ok=true;
  try{
   using(var lease=MaintenanceLease.TryAcquire()){
    if(lease==null){ok=false;lines.Add("[!] Another Pocket Node setup/uninstall is currently running.");}
   }
   try{InstallSupport.RequireStopped();lines.Add("[OK] No running Pocket Node instance detected");}
   catch(Exception ex){ok=false;lines.Add("[!] "+ex.Message);}
   var missing=Requirements.Missing();
   if(missing.Length==0)lines.Add("[OK] Windows x64, .NET 4.7.2+, Node.js 24.18+, WebView2 Runtime");
   else{ok=false;foreach(var m in missing)lines.Add("[!] "+m);}
   string startup=InstallSupport.StartupCommand();
   if(!String.IsNullOrEmpty(startup)&&!InstallSupport.Equal(startup,InstallSupport.Quoted(InstallSupport.App)+" --background"))
    lines.Add("[i] Existing startup entry kept; update via new tray menu if desired.");
  }catch(Exception ex){ok=false;lines.Add("[!] "+ex.Message);}

  bodyText.Text=ok?"All system requirements passed. Click Install to begin copying files.":"Resolve the highlighted item(s) below, then click Recheck.";
  detailText.ForeColor=ok?AccentGreen:Color.FromArgb(243,205,144);
  detailText.Text=String.Join("\r\n",lines);
  nextBtn.Text=ok?"Install":"Recheck";
  nextBtn.Enabled=true;backBtn.Enabled=true;
 }

 async void OnNext(){
  if(step==1){ShowStep(2);return;}
  if(step==2){
   if(nextBtn.Text=="Recheck"){RunChecks();return;}
   await StartInstall();
   return;
  }
  if(step==4){
   if(installedOk&&launchCheck.Checked){
    try{Process.Start(InstallSupport.App);}catch(Exception ex){MessageBox.Show(ex.Message,"Pocket Node");}
   }
   Close();
  }
 }

 async Task StartInstall(){
  installing=true;bool createDesktop=desktopCheck.Checked;
  ShowStep(3);
  string error=null;
  await Task.Run(()=>{
   try{
    using(var resource=Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip"))
    using(var zip=new ZipArchive(resource,ZipArchiveMode.Read)){
     byte[] manifest;var items=Setup.Verify(zip,out manifest);
     using(var lease=MaintenanceLease.TryAcquire()){
      if(lease==null)throw new IOException("Exit Pocket Node or wait for the other maintenance task to finish.");
      InstallSupport.RequireStopped();
      var missing=Requirements.Missing();
      if(missing.Length>0)throw new IOException(String.Join("\n",missing));
      string target=InstallSupport.Target;
      InstallSupport.EnsureDirectory(InstallSupport.Home);
      InstallSupport.EnsureDirectory(InstallSupport.Maintenance);
      long size=items.Sum(x=>x.Size);
      bool sameExisting=false;
      if(InstallSupport.Exists(target)){
       InstallSupport.CheckDirectory(target);
       string marker=InstallSupport.CheckedPath(target,ReleaseInfo.ManifestName);
       sameExisting=File.Exists(marker)&&new FileInfo(marker).Length==manifest.Length&&File.ReadAllBytes(marker).SequenceEqual(manifest)&&items.All(x=>InstallSupport.Matches(InstallSupport.CheckedPath(target,x.Name),x));
      }
      if(sameExisting){
       Report(85,"Existing verified version matches package.");
      }else{
       if(new DriveInfo(Path.GetPathRoot(target)).AvailableFreeSpace<size+32L*1024*1024)throw new IOException("Insufficient free disk space.");
       string stage=Path.Combine(InstallSupport.Home,"install-"+Guid.NewGuid().ToString("N"));
       string backup=Path.Combine(InstallSupport.Home,"backup-"+Guid.NewGuid().ToString("N"));
       try{
        Directory.CreateDirectory(stage);
        int count=items.Count;
        for(int i=0;i<count;i++){
         var item=items[i];
         string dest=InstallSupport.SafePath(stage,item.Name);
         Directory.CreateDirectory(Path.GetDirectoryName(dest));
         using(var input=zip.GetEntry(item.Name).Open())using(var output=new FileStream(dest,FileMode.CreateNew,FileAccess.Write))input.CopyTo(output);
         if(!InstallSupport.Matches(dest,item))throw new IOException("Extraction check failed: "+item.Name);
         int pct=10+(int)((i+1)*75.0/Math.Max(1,count));
         Report(pct,"Extracted ("+(i+1)+"/"+count+"): "+item.Name);
        }
        File.WriteAllBytes(Path.Combine(stage,ReleaseInfo.ManifestName),manifest);
        if(InstallSupport.Exists(target))Directory.Move(target,backup);
        try{
         Directory.Move(stage,target);
        }catch{
         if(!InstallSupport.Exists(target)&&InstallSupport.Exists(backup))Directory.Move(backup,target);
         throw;
        }
        if(InstallSupport.Exists(backup))Directory.Delete(backup,true);
       }finally{if(Directory.Exists(stage))Directory.Delete(stage,true);}
      }
      published=true;
      Report(90,"Registering uninstaller and shortcuts...");
      string source=InstallSupport.CheckedPath(target,"PocketNode-Uninstall.exe");
      if(InstallSupport.Exists(InstallSupport.Uninstaller))InstallSupport.NoReparse(InstallSupport.Uninstaller);
      if(!InstallSupport.Exists(InstallSupport.Uninstaller)||!InstallSupport.SameFile(source,InstallSupport.Uninstaller))File.Copy(source,InstallSupport.Uninstaller,true);
      InstallSupport.CreateShortcuts(createDesktop);
      InstallSupport.Register(size);
      Report(100,"Done.");
     }
    }
   }catch(Exception ex){
    error=ex.Message+(published?"\r\n\r\nApplication files remain at "+InstallSupport.Target+".":"");
   }
  });
  installing=false;
  installedOk=(error==null);
  if(error!=null){detailText.ForeColor=Color.FromArgb(255,180,169);detailText.Text=error;}
  ShowStep(4);
 }

 void Report(int pct,string text){
  if(IsDisposed)return;
  BeginInvoke(new Action(()=>{
   if(IsDisposed)return;
   progress.Value=Math.Max(0,Math.Min(100,pct));
   detailText.Text=text;
  }));
 }
}
