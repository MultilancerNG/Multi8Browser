package com.multi8browser.mobile;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;

/** Validated HTTPS address. Only the normalized origin is stored on the device. */
final class WorkspaceAddress {
    final String url;
    final String origin;
    final String displayHost;

    private WorkspaceAddress(URI uri) {
        String host = uri.getHost().toLowerCase(Locale.ROOT);
        int port = uri.getPort();
        displayHost = host + (port < 0 || port == 443 ? "" : ":" + port);
        origin = "https://" + displayHost;
        url = uri.toASCIIString();
    }

    static WorkspaceAddress parse(String text) {
        if (text == null || text.length() > 8192) return null;
        try {
            URI uri = new URI(text.trim());
            int port = uri.getPort();
            if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getHost() == null ||
                    uri.getRawUserInfo() != null || port == 0 || port > 65535 ||
                    uri.getRawAuthority().endsWith(":") || uri.getRawAuthority().contains("%")) return null;
            return new WorkspaceAddress(uri);
        } catch (URISyntaxException | IllegalArgumentException e) {
            return null;
        }
    }

    boolean contains(String other) {
        WorkspaceAddress destination = parse(other);
        return destination != null && origin.equals(destination.origin);
    }
}
