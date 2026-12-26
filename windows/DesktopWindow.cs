using System;
using System.IO;
using System.Drawing;
using System.Windows.Forms;
using System.Diagnostics;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

// WebView2 is hosted inside our own WinForms window. It can display only
// the authenticated loopback management dashboard, not arbitrary websites.
internal sealed class DesktopWindow : Form {
 readonly Uri dashboard;
 readonly WebView2 view=new WebView2();
 readonly Label status=new Label();
 readonly Action<string> failure;
 bool initialized, closing, announced;
 bool? lastNativeHidden;
 public DesktopWindow(string privateUrl,Action<string> onFailure){
  dashboard=new Uri(privateUrl);
  failure=onFailure;
  Text="Pocket Node "+ReleaseInfo.Version;
  Size=new Size(1160,790);
  MinimumSize=new Size(760,550);
  StartPosition=FormStartPosition.CenterScreen;
  BackColor=Color.FromArgb(14,14,15);
  ForeColor=Color.White;
  Icon=System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath);
  view.Dock=DockStyle.Fill;
  view.Visible=true;
  status.Dock=DockStyle.Fill;
  status.TextAlign=ContentAlignment.MiddleCenter;
  status.ForeColor=Color.Gainsboro;
  status.Font=new Font("Segoe UI",12);
  status.Text="Starting Pocket Node...";
  Controls.Add(view);Controls.Add(status);status.BringToFront();
  Shown+=async (s,e)=>await Initialize();
  VisibleChanged+=(s,e)=>SendVisibility();
  Resize+=(s,e)=>SendVisibility();
  FormClosing+=(s,e)=>{
   if(closing||e.CloseReason==CloseReason.WindowsShutDown||e.CloseReason==CloseReason.TaskManagerClosing)return;
   e.Cancel=true;Hide();
   if(!announced){announced=true;MessageBox.Show("Pocket Node is still running in the notification area. Right-click its tray icon and choose Exit Pocket Node to stop hosting.","Pocket Node");}
  };
 }
 bool IsDashboard(string value){
  Uri u;
  if(!Uri.TryCreate(value,UriKind.Absolute,out u))return false;
  return u.Scheme=="http"&&u.Host==dashboard.Host&&u.Port==dashboard.Port&&
   u.UserInfo.Length==0&&u.AbsolutePath.StartsWith(dashboard.AbsolutePath,StringComparison.Ordinal);
 }
 bool IsPage(string value,string page){
  Uri u;
  return IsDashboard(value)&&Uri.TryCreate(value,UriKind.Absolute,out u)&&
   u.AbsolutePath==new Uri(dashboard,page).AbsolutePath;
 }
 static void OpenExternal(string value){
  Uri u;
  if(!Uri.TryCreate(value,UriKind.Absolute,out u)||!(u.Scheme=="http"||u.Scheme=="https"))return;
  try{Process.Start(new ProcessStartInfo(u.AbsoluteUri){UseShellExecute=true});}
  catch(Exception e){MessageBox.Show(e.Message,"Open website");}
 }
 async System.Threading.Tasks.Task Initialize(){
  if(initialized)return;
  initialized=true;
  try{
   string profile=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"PocketNode","WebView2");
   Directory.CreateDirectory(profile);
   var env=await CoreWebView2Environment.CreateAsync(null,profile);
   await view.EnsureCoreWebView2Async(env);
   if(closing||IsDisposed)return;
   var core=view.CoreWebView2;
   core.Settings.AreHostObjectsAllowed=false;
   core.Settings.AreDevToolsEnabled=false;
   core.Settings.IsWebMessageEnabled=true;
   core.Settings.IsStatusBarEnabled=false;
   core.Settings.IsBuiltInErrorPageEnabled=false;
   core.NavigationStarting+=(s,e)=>{
    if(IsDashboard(e.Uri))return;
    e.Cancel=true;
    if(e.IsUserInitiated)OpenExternal(e.Uri);
   };
   core.NewWindowRequested+=(s,e)=>{
    e.Handled=true;
    if(e.IsUserInitiated)OpenExternal(e.Uri);
   };
   core.PermissionRequested+=(s,e)=>{e.State=CoreWebView2PermissionState.Deny;};
   core.WebMessageReceived+=(s,e)=>{
    string message;
    try{message=e.TryGetWebMessageAsString();}catch{return;}
    string page,reply,description;
    if(message=="open-installed-apps"){
     if(IsPage(e.Source,"release.html")&&IsPage(core.Source,"release.html")){
      try{Process.Start(new ProcessStartInfo("ms-settings:appsfeatures"){UseShellExecute=true});}
      catch(Exception ex){MessageBox.Show(ex.Message,"Pocket Node");}
     }
     return;
    }
    if(message=="open-firewall-settings"){
     if(IsPage(e.Source,"security.html")&&IsPage(core.Source,"security.html")){
      try{Process.Start(new ProcessStartInfo(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System),"wf.msc")){UseShellExecute=true});}
      catch(Exception ex){MessageBox.Show("Unable to open Windows Firewall settings: "+ex.Message,"Pocket Node");}
     }
     return;
    }
    if(message=="choose-hosting-folder"){page="hosting.html";reply="hosting-folder:";description="Choose a local website project or static output folder";}
    else if(message=="choose-cloud-folder"){page="cloud/";reply="cloud-folder:";description="Choose a dedicated folder for your personal cloud";}
    else return;
    if(!IsPage(e.Source,page)||!IsPage(core.Source,page))return;
    BeginInvoke(new Action(()=>{
     if(closing||!IsPage(core.Source,page))return;
     using(var picker=new FolderBrowserDialog()){
      picker.Description=description;picker.ShowNewFolderButton=false;
      if(picker.ShowDialog(this)==DialogResult.OK&&IsPage(core.Source,page))
       core.PostWebMessageAsString(reply+picker.SelectedPath);
     }
    }));
   };
   core.DownloadStarting+=(s,e)=>{
    // Restrict native downloads to exact dashboard routes and their own pages.
    bool cloudDownload=(IsPage(e.DownloadOperation.Uri,"cloud/download")||IsPage(e.DownloadOperation.Uri,"cloud/bundle"))&&IsPage(core.Source,"cloud/");
    bool databaseDownload=(IsPage(e.DownloadOperation.Uri,"database/export")||IsPage(e.DownloadOperation.Uri,"database/export-table")||IsPage(e.DownloadOperation.Uri,"database/download-backup"))&&IsPage(core.Source,"database.html");
    if(!cloudDownload&&!databaseDownload){e.Cancel=true;return;}
    var deferral=e.GetDeferral();
    e.Handled=true;
    BeginInvoke(new Action(()=>{
     try{
      if(closing){e.Cancel=true;return;}
      using(var picker=new SaveFileDialog()){
       picker.Title="Save Pocket Node file";picker.FileName=Path.GetFileName(e.ResultFilePath);
       picker.Filter="All files (*.*)|*.*";picker.AddExtension=false;picker.OverwritePrompt=true;
       if(picker.ShowDialog(this)!=DialogResult.OK){e.Cancel=true;return;}
       // Never overwrite an existing file, including the original shared file.
       if(File.Exists(picker.FileName)){e.Cancel=true;MessageBox.Show("Choose a new filename or another folder. Existing files are not overwritten.","Pocket Node");return;}
       e.ResultFilePath=picker.FileName;
       var download=e.DownloadOperation;
       download.StateChanged+=(sender,args)=>{
        if(download.State==CoreWebView2DownloadState.Interrupted&&!closing)
         BeginInvoke(new Action(()=>MessageBox.Show("Download interrupted: "+download.InterruptReason,"Pocket Node")));
       };
      }
     }catch(Exception ex){e.Cancel=true;if(!closing)MessageBox.Show(ex.Message,"Pocket Node");}
     finally{deferral.Complete();}
    }));
   };
   core.NavigationCompleted+=(s,e)=>{
    if(e.IsSuccess){status.Visible=false;view.Visible=true;view.BringToFront();lastNativeHidden=null;SendVisibility();}
    else{status.Text="Dashboard could not load. Exit Pocket Node from the tray and reopen it.";status.Visible=true;status.BringToFront();}
   };
   core.Navigate(dashboard.AbsoluteUri);
  }catch(Exception e){
   if(!closing&&!IsDisposed)failure("Could not initialize the desktop window. Ensure Microsoft Edge WebView2 Runtime is installed, then reopen Pocket Node.\n\n"+e.Message);
  }
 }
 void SendVisibility(){
  try{
   var core=view.CoreWebView2;
   bool hidden=!Visible||WindowState==FormWindowState.Minimized;
   if(core!=null&&IsDashboard(core.Source)&&lastNativeHidden!=hidden){core.PostWebMessageAsString(hidden?"dashboard-visibility:hidden":"dashboard-visibility:visible");lastNativeHidden=hidden;}
  }catch{}
 }
 public void Reveal(){
  if(IsDisposed||closing)return;
  if(!Visible)Show();
  if(WindowState==FormWindowState.Minimized)WindowState=FormWindowState.Normal;
  Activate();BringToFront();
 }
 public void ExitWindow(){closing=true;Close();Dispose();}
}
