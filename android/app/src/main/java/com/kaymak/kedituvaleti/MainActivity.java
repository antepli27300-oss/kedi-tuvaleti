package com.kaymak.kedituvaleti;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

// Kedi Tuvaleti: web uygulamasını (GitHub Pages) tam ekran açan basit kabuk.
public class MainActivity extends Activity {
    private static final String APP_URL = "https://antepli27300-oss.github.io/kedi-tuvaleti/";
    private WebView web;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        web = new WebView(this);
        web.setBackgroundColor(0xFFF6F4F0);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);   // ayarlar (sunucu, şifre, kedi kiloları) kalıcı kalsın
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (u.toString().startsWith(APP_URL)) return false;
                startActivity(new Intent(Intent.ACTION_VIEW, u));
                return true;
            }
        });
        setContentView(web);
        if (savedInstanceState != null) web.restoreState(savedInstanceState);
        else web.loadUrl(APP_URL);
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    public void onBackPressed() {
        // Ayarlar açıksa ana ekrana dön, değilse uygulamadan çık
        web.evaluateJavascript(
            "(function(){var s=document.getElementById('settings');if(s&&!s.classList.contains('hidden')){show('home');return 'back';}return 'exit';})()",
            v -> { if (!"\"back\"".equals(v)) MainActivity.super.onBackPressed(); });
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
    }

    @Override
    protected void onPause() {
        web.onPause();
        super.onPause();
    }
}
