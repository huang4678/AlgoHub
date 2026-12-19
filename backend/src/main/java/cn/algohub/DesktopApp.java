package cn.algohub;

import java.awt.*;
import java.awt.image.BufferedImage;
import java.net.*;
import java.net.http.*;
import java.io.*;
import java.nio.file.*;
import java.time.Duration;
import javax.swing.JOptionPane;

public class DesktopApp {
    static final URI home=URI.create("http://127.0.0.1:18761/");
    static void open(){
        try {Desktop.getDesktop().browse(home);}
        catch(Exception e){JOptionPane.showMessageDialog(null,"请在浏览器打开 "+home);}
    }
    public static void main(String[] args)throws Exception {
        System.setProperty("java.awt.headless","false");
        var folder=Paths.get(System.getProperty("user.home"),".algohub");
        Files.createDirectories(folder);
        var log=new PrintStream(new FileOutputStream(folder.resolve("startup.log").toFile(),true),true,"UTF-8");
        System.setErr(log); System.setOut(log);
        try {
            var client=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build();
            var request=HttpRequest.newBuilder(home.resolve("/api/health")).timeout(Duration.ofSeconds(3)).build();
            if(client.send(request,HttpResponse.BodyHandlers.ofString()).body().contains("AlgoHub")){open();return;}
        }catch(IOException ignored){}
        try {
            Hub.main(args);
            if(SystemTray.isSupported()){
                var image=new BufferedImage(32,32,BufferedImage.TYPE_INT_ARGB);
                var g=image.createGraphics();g.setColor(new Color(17,85,116));g.fillRoundRect(0,0,32,32,9,9);
                g.setColor(Color.WHITE);g.setFont(new Font("SansSerif",Font.BOLD,25));g.drawString("A",6,25);g.dispose();
                PopupMenu menu=new PopupMenu();
                MenuItem browse=new MenuItem("打开 AlgoHub"),quit=new MenuItem("退出 AlgoHub");
                menu.add(browse);menu.add(quit);
                browse.addActionListener(e->open());quit.addActionListener(e->System.exit(0));
                var icon=new TrayIcon(image,"AlgoHub",menu);icon.setImageAutoSize(true);
                icon.addActionListener(e->open());SystemTray.getSystemTray().add(icon);
            }
            open();
        }catch(Throwable t){
            t.printStackTrace();
            JOptionPane.showMessageDialog(null,"启动失败，请检查端口18761及日志 "+folder.resolve("startup.log"));
            System.exit(1);
        }
    }
}
