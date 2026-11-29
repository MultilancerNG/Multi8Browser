package com.multi8browser.mobile;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.webkit.CookieManager;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ServiceWorkerController;
import android.webkit.SslErrorHandler;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.PopupMenu;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.io.ByteArrayInputStream;
import java.util.Collections;

public final class MainActivity extends Activity {
    private static final int MATCH = ViewGroup.LayoutParams.MATCH_PARENT;
    private static final int WRAP = ViewGroup.LayoutParams.WRAP_CONTENT;
    private static final String ORIGIN = "workspaceOrigin";

    private static final String FAILED_RENDERER_ORIGIN = "failedRendererOrigin";

    private FrameLayout root;
    private SharedPreferences preferences;
    private WebView browser;
    private boolean changingWorkspace;
    private boolean showingRecovery;
    private boolean dark;
    private int surface, background, ink, muted, accent, boundary;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        dark = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
                == Configuration.UI_MODE_NIGHT_YES;
        surface = color("#FFFFFF", "#121925");
        background = color("#F5F8F9", "#0B1018");
        ink = color("#152527", "#EDF3FA");
        muted = color("#53666B", "#A5B4C2");
        accent = color("#08776C", "#56E6D2");
        boundary = color("#CBD9DC", "#30404E");
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        getWindow().setStatusBarColor(background);
        getWindow().setNavigationBarColor(background);
        getWindow().getDecorView().setSystemUiVisibility(dark ? 0 :
                View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);

        root = new FrameLayout(this);
        root.setBackgroundColor(background);
        if (Build.VERSION.SDK_INT >= 35) {
            root.setOnApplyWindowInsetsListener((view, insets) -> {
                android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        setContentView(root);
        preferences = getSharedPreferences("workspace", MODE_PRIVATE);
        WebView.setWebContentsDebuggingEnabled(false);
        // Workspace traffic uses normal page requests. A background service worker
        // must never outlive the origin checks attached to its visible WebView.
        ServiceWorkerController.getInstance().getServiceWorkerWebSettings().setBlockNetworkLoads(true);
        ServiceWorkerController.getInstance().getServiceWorkerWebSettings().setAllowFileAccess(false);
        ServiceWorkerController.getInstance().getServiceWorkerWebSettings().setAllowContentAccess(false);
        handleIntent(getIntent());
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (!changingWorkspace) handleIntent(intent);
    }

    private void handleIntent(Intent intent) {
        String supplied = null;
        if (intent != null && Intent.ACTION_SEND.equals(intent.getAction())) {
            CharSequence share = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
            if (share != null) supplied = share.toString().trim();
        } else if (intent != null && Intent.ACTION_VIEW.equals(intent.getAction())) {
            supplied = intent.getDataString();
        }
        // Do not retain an invitation in the activity intent across recreation.
        setIntent(new Intent(this, MainActivity.class));
        WorkspaceAddress saved = savedAddress();
        WorkspaceAddress incoming = WorkspaceAddress.parse(supplied);
        if (supplied != null && (saved == null || incoming == null || !saved.origin.equals(incoming.origin))) {
            showSetup(supplied.length() > 8192 ? "" : supplied);
        } else if (incoming != null) {
            resumeWorkspace(incoming);
        } else if (saved != null) {
            resumeWorkspace(saved);
        } else {
            showSetup("");
        }
    }

    private WorkspaceAddress savedAddress() {
        return WorkspaceAddress.parse(preferences.getString(ORIGIN, ""));
    }

    private void resumeWorkspace(WorkspaceAddress target) {
        if (target.origin.equals(preferences.getString(FAILED_RENDERER_ORIGIN, ""))) {
            showRecovery(target);
        } else {
            openBrowser(target);
        }
    }

    private int color(String light, String night) { return Color.parseColor(dark ? night : light); }
    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }
    private GradientDrawable shape(int fill, int radius, int stroke) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(fill);
        d.setCornerRadius(dp(radius));
        if (stroke != 0) d.setStroke(dp(1), stroke);
        return d;
    }
    private TextView label(String value, int size, int tint, boolean bold) {
        TextView text = new TextView(this);
        text.setText(value);
        text.setTextSize(size);
        text.setTextColor(tint);
        if (bold) text.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        return text;
    }
    private Button button(String value, boolean primary) {
        Button button = new Button(this);
        button.setAllCaps(false);
        button.setText(value);
        button.setTextSize(15);
        button.setMinHeight(dp(48));
        button.setPadding(dp(14), dp(4), dp(14), dp(4));
        button.setTextColor(primary ? color("#FFFFFF", "#0B2723") : accent);
        button.setBackground(shape(primary ? accent : surface, 10, primary ? 0 : boundary));
        return button;
    }
    private LinearLayout.LayoutParams row(int marginTop) {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(MATCH, WRAP);
        lp.topMargin = dp(marginTop);
        return lp;
    }
    private void discardBrowser() {
        if (browser == null) return;
        WebView old = browser;
        browser = null;
        old.stopLoading();
        if (old.getParent() instanceof ViewGroup) ((ViewGroup)old.getParent()).removeView(old);
        old.destroy();
    }

    private void showSetup(String suggestion) {
        showingRecovery = false;
        discardBrowser();
        root.removeAllViews();
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        root.addView(scroll, new FrameLayout.LayoutParams(MATCH, MATCH));
        LinearLayout center = new LinearLayout(this);
        center.setGravity(Gravity.CENTER);
        center.setPadding(dp(18), dp(24), dp(18), dp(24));
        scroll.addView(center, new ScrollView.LayoutParams(MATCH, WRAP));
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(shape(surface, 20, boundary));
        card.setPadding(dp(23), dp(26), dp(23), dp(24));
        card.setFocusableInTouchMode(true);
        int width = Math.min(dp(440), getResources().getDisplayMetrics().widthPixels - dp(36));
        center.addView(card, new LinearLayout.LayoutParams(width, WRAP));
        ImageView icon = new ImageView(this);
        icon.setImageResource(R.drawable.ic_multi8);
        icon.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        card.addView(icon, new LinearLayout.LayoutParams(dp(47), dp(47)));
        card.addView(label("Multi8Browser", 17, accent, true), row(15));
        card.addView(label("Connect your workspace", 27, ink, true), row(12));
        TextView intro = label("Enter the HTTPS address from your desktop host, or paste a private invitation link from a teammate.", 16, muted, false);
        intro.setLineSpacing(dp(2), 1);
        card.addView(intro, row(8));
        EditText entry = new EditText(this);
        entry.setId(View.generateViewId());
        entry.setSaveEnabled(false);
        entry.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        TextView field = label("Workspace address", 14, ink, true);
        field.setLabelFor(entry.getId());
        card.addView(field, row(24));
        entry.setSingleLine();
        entry.setTextSize(16);
        entry.setTextColor(ink);
        entry.setHintTextColor(muted);
        entry.setHint("https://workspace.example.com");
        entry.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        entry.setImeOptions(EditorInfo.IME_ACTION_GO | EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING);
        entry.setBackground(shape(background, 10, boundary));
        entry.setPadding(dp(12), dp(10), dp(12), dp(10));
        entry.setMinHeight(dp(50));
        entry.setText(suggestion);
        card.addView(entry, row(7));
        Button connect = button("Open workspace", true);
        card.addView(connect, row(18));
        connect.setOnClickListener(v -> {
            WorkspaceAddress target = WorkspaceAddress.parse(entry.getText().toString());
            if (target == null) {
                entry.setError("Enter an HTTPS address with a valid hostname.");
                entry.requestFocus();
                return;
            }
            InputMethodManager ime = (InputMethodManager)getSystemService(Context.INPUT_METHOD_SERVICE);
            if (ime != null) ime.hideSoftInputFromWindow(entry.getWindowToken(), 0);
            confirmWorkspace(target);
        });
        entry.setOnEditorActionListener((v, action, event) -> {
            if (action != EditorInfo.IME_ACTION_GO) return false;
            connect.performClick();
            return true;
        });
        WorkspaceAddress saved = savedAddress();
        if (saved != null) {
            Button cancel = button("Return to " + saved.displayHost, false);
            card.addView(cancel, row(9));
            cancel.setOnClickListener(v -> resumeWorkspace(saved));
        }
        card.requestFocus();
    }

    private void confirmWorkspace(WorkspaceAddress target) {
        WorkspaceAddress saved = savedAddress();
        if (saved != null && !target.origin.equals(saved.origin)) {
            new AlertDialog.Builder(this).setTitle("Switch workspace?")
                .setMessage("Switch from " + saved.displayHost + " to " + target.displayHost
                        + "? This clears the previous workspace’s cookies and local web data on this device.")
                .setNegativeButton("Cancel", null)
                .setPositiveButton("Switch workspace", (dialog, which) -> clearThenOpen(target)).show();
        } else if (saved == null) {
            // Explicitly confirm the parsed host, including when another app shared a link.
            new AlertDialog.Builder(this).setTitle("Connect to " + target.displayHost + "?")
                .setMessage("Use the workspace address supplied by your team administrator.")
                .setNegativeButton("Cancel", null)
                .setPositiveButton("Connect", (dialog, which) -> clearThenOpen(target)).show();
        } else openBrowser(target);
    }

    private void clearThenOpen(WorkspaceAddress target) {
        if (changingWorkspace) return;
        changingWorkspace = true;
        preferences.edit().remove(ORIGIN).commit();
        discardBrowser();
        root.removeAllViews();
        root.addView(new ProgressBar(this), new FrameLayout.LayoutParams(dp(44), dp(44), Gravity.CENTER));
        WebStorage.getInstance().deleteAllData();
        CookieManager cookies = CookieManager.getInstance();
        cookies.removeAllCookies(removed -> {
            cookies.flush();
            if (isFinishing() || isDestroyed()) return;
            preferences.edit().putString(ORIGIN, target.origin).apply();
            changingWorkspace = false;
            openBrowser(target, true);
        });
    }

    private void openBrowser(WorkspaceAddress target) {
        openBrowser(target, false);
    }

    private void openBrowser(WorkspaceAddress target, boolean clearCache) {
        showingRecovery = false;
        discardBrowser();
        root.removeAllViews();
        LinearLayout column = new LinearLayout(this);
        column.setOrientation(LinearLayout.VERTICAL);
        root.addView(column, new FrameLayout.LayoutParams(MATCH, MATCH));
        LinearLayout toolbar = new LinearLayout(this);
        toolbar.setBackgroundColor(surface);
        toolbar.setPadding(dp(12), dp(3), dp(8), dp(3));
        toolbar.setGravity(Gravity.CENTER_VERTICAL);
        column.addView(toolbar, new LinearLayout.LayoutParams(MATCH, dp(52)));
        ImageView mark = new ImageView(this);
        mark.setImageResource(R.drawable.ic_multi8);
        mark.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        toolbar.addView(mark, new LinearLayout.LayoutParams(dp(29), dp(29)));
        TextView host = label(target.displayHost, 14, ink, true);
        host.setSingleLine(true);
        host.setEllipsize(android.text.TextUtils.TruncateAt.END);
        host.setPadding(dp(9), 0, dp(6), 0);
        toolbar.addView(host, new LinearLayout.LayoutParams(0, WRAP, 1));
        Button settings = button("Workspace", false);
        toolbar.addView(settings, new LinearLayout.LayoutParams(WRAP, dp(45)));
        ProgressBar progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setMax(100);
        column.addView(progress, new LinearLayout.LayoutParams(MATCH, dp(2)));
        WebView web = new WebView(this);
        browser = web;
        web.setSaveEnabled(false);
        web.setBackgroundColor(background);
        column.addView(web, new LinearLayout.LayoutParams(MATCH, 0, 1));
        WebSettings security = web.getSettings();
        security.setJavaScriptEnabled(true);
        security.setDomStorageEnabled(true);
        security.setAllowFileAccess(false);
        security.setAllowContentAccess(false);
        security.setAllowFileAccessFromFileURLs(false);
        security.setAllowUniversalAccessFromFileURLs(false);
        security.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        security.setSafeBrowsingEnabled(true);
        security.setGeolocationEnabled(false);
        security.setJavaScriptCanOpenWindowsAutomatically(false);
        security.setSupportMultipleWindows(false);
        security.setCacheMode(WebSettings.LOAD_NO_CACHE);
        security.setMediaPlaybackRequiresUserGesture(true);
        security.setUseWideViewPort(true);
        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(web, false);
        web.setDownloadListener((url, ua, disposition, type, size) ->
                Toast.makeText(this, "Downloads are disabled in this workspace.", Toast.LENGTH_SHORT).show());
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onProgressChanged(WebView view, int percent) {
                progress.setProgress(percent);
                progress.setVisibility(percent < 100 ? View.VISIBLE : View.INVISIBLE);
            }
            @Override public void onPermissionRequest(PermissionRequest request) { request.deny(); }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail reason) {
                // Android disallows further browser calls, including stopLoading(), on this instance.
                if (view != browser) return true;
                browser = null;
                if (view.getParent() instanceof ViewGroup) {
                    ((ViewGroup) view.getParent()).removeView(view);
                }
                view.destroy();
                preferences.edit().putString(FAILED_RENDERER_ORIGIN, target.origin).commit();
                if (!isFinishing() && !isDestroyed()) showRecovery(target);
                return true;
            }
            @Override public void onPageCommitVisible(WebView view, String url) {
                if (view == browser && target.contains(url)
                        && target.origin.equals(preferences.getString(FAILED_RENDERER_ORIGIN, ""))) {
                    preferences.edit().remove(FAILED_RENDERER_ORIGIN).apply();
                }
            }
            @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                if (view == browser && !target.contains(url)) {
                    view.stopLoading();
                    connectionFailed(target, "This address is outside the connected workspace.");
                }
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (target.contains(request.getUrl().toString())) return false;
                if (request.isForMainFrame()) {
                    Toast.makeText(MainActivity.this, "Open another host from the Workspace menu.", Toast.LENGTH_SHORT).show();
                }
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (target.contains(request.getUrl().toString())) return null;
                return new WebResourceResponse("text/plain", "UTF-8", 403, "Blocked",
                        Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
            }
            @Override public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                handler.cancel();
                if (view == browser) connectionFailed(target, "Your phone could not verify the workspace certificate.");
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (view == browser && request.isForMainFrame())
                    connectionFailed(target, "Check your connection and confirm the workspace address with your administrator.");
            }
        });
        settings.setOnClickListener(v -> {
            PopupMenu menu = new PopupMenu(this, settings);
            menu.getMenu().add("Reload workspace").setOnMenuItemClickListener(item -> { web.reload(); return true; });
            menu.getMenu().add("Change workspace").setOnMenuItemClickListener(item -> { showSetup(target.origin); return true; });
            menu.show();
        });
        if (clearCache) {
            web.clearCache(true);
            web.clearFormData();
            web.clearHistory();
        }
        web.loadUrl(target.url);
    }

    private void showRecovery(WorkspaceAddress target) {
        showingRecovery = true;
        root.removeAllViews();
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        root.addView(scroll, new FrameLayout.LayoutParams(MATCH, MATCH));
        LinearLayout panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setGravity(Gravity.CENTER_VERTICAL);
        panel.setPadding(dp(24), dp(24), dp(24), dp(24));
        scroll.addView(panel, new ScrollView.LayoutParams(MATCH, WRAP));
        panel.addView(label(target.displayHost, 15, accent, true), row(0));
        panel.addView(label("Browser stopped", 27, ink, true), row(8));
        panel.addView(label("Android closed the web renderer. Retry to reopen your workspace. If this happens again, update Android System WebView or Chrome on your device.", 16, muted, false), row(12));
        Button retry = button("Retry workspace", true);
        panel.addView(retry, row(24));
        retry.setOnClickListener(v -> openBrowser(target));
        Button change = button("Change workspace", false);
        panel.addView(change, row(9));
        change.setOnClickListener(v -> showSetup(target.origin));
    }

    private void connectionFailed(WorkspaceAddress target, String message) {
        // Destroy the WebView after its current callback has returned.
        WebView failed = browser;
        root.post(() -> {
            if (browser != failed) return;
            showSetup(target.origin);
            new AlertDialog.Builder(this).setTitle("Workspace unavailable").setMessage(message)
                    .setNegativeButton("Edit address", null)
                    .setPositiveButton("Retry", (d, w) -> openBrowser(target)).show();
        });
    }

    @Override public void onBackPressed() {
        if (changingWorkspace) return;
        if (browser != null && browser.canGoBack()) browser.goBack();
        else if (browser == null && !showingRecovery && savedAddress() != null) resumeWorkspace(savedAddress());
        else super.onBackPressed();
    }
    @Override protected void onPause() {
        if (browser != null) browser.onPause();
        super.onPause();
    }
    @Override protected void onResume() {
        super.onResume();
        if (browser != null) browser.onResume();
    }
    @Override protected void onDestroy() {
        discardBrowser();
        super.onDestroy();
    }
}
