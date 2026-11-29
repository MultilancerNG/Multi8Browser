package com.multi8browser.mobile;

/** Standalone Java check for workspace setup, sharing links, and origin comparisons. */
public final class WorkspaceAddressTest {
    public static void main(String[] args) {
        String root = "https://workspace.example.org";
        WorkspaceAddress standard = WorkspaceAddress.parse(root);
        check(standard != null && standard.origin.equals(root));
        check(standard.contains("https://WORKSPACE.example.org:443/app"));
        check(standard.contains(root + "/api/state"));
        check(standard.contains(root + "/mcp"));
        check(!standard.contains("https://other.example.org"));
        check(!standard.contains(root + ":8443/"));
        check(!standard.contains("http://workspace.example.org"));
        check(!standard.contains("file:///tmp/index.html"));

        String invitation = root + "/#invite=sample-invitation";
        WorkspaceAddress invited = WorkspaceAddress.parse(invitation);
        check(invited != null && invited.url.equals(invitation));
        check(invited.origin.equals(standard.origin));
        check(!invited.displayHost.contains("invite"));

        WorkspaceAddress port = WorkspaceAddress.parse(root + ":8443/#team");
        check(port != null && port.displayHost.equals("workspace.example.org:8443"));
        check(port.contains(root + ":8443/api/state"));
        WorkspaceAddress ipv6 = WorkspaceAddress.parse("https://[::1]:8443/");
        check(ipv6 != null && ipv6.contains("https://[::1]:8443/#profiles"));

        for (String invalid : new String[] {null, "", "workspace.example.org", "//workspace.example.org",
                "https://", "https://name@workspace.example.org", "https://workspace.example.org:",
                "https://workspace.example.org:0", "https://workspace.example.org:65536"}) {
            check(WorkspaceAddress.parse(invalid) == null);
        }
        System.out.println("Android workspace address checks passed");
    }

    private static void check(boolean expected) {
        if (!expected) throw new AssertionError("Workspace address check failed");
    }
}
