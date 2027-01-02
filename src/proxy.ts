
import { checkProtectedIp } from "@/lib/security/ip-access";
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

export async function proxy(request: NextRequest) {
    // JAAD_SIGNED_PHONE_CALLBACK
    // Authentication is enforced by the signed provider callback.
    if (
        request.method === 'POST' &&
        request.nextUrl.pathname === '/api/twilio/phone-verification'
    ) {
        return NextResponse.next();
    }

  // Keep customer workspaces locked until tenant isolation is verified.
  if (
    process.env.CUSTOMER_ERP_TENANT_MODE !== "enabled" &&
    (
      request.nextUrl.pathname === "/customer/dashboard/workspace" ||
      request.nextUrl.pathname.startsWith("/customer/dashboard/workspace/")
    )
  ) {
    return new NextResponse(
      "Customer ERP workspace is locked pending tenant-isolation verification.",
      { status: 503 }
    );
  }

  const pathname = request.nextUrl.pathname;

  const publicRoutes = [
    "/privacy-policy",
    "/terms-of-service",
    "/user-agreement",
    "/cookie-policy",
    "/customer-protection",
    "/data-processing-addendum",
    "/",
    "/erp",
    "/admin/login",
    "/admin/verify",
    "/admin/forgot-password",
    "/admin/reset-password",
    "/customer/login",
    "/customer/verify",
    "/customer/reset-password",
    "/customer/customer/reset-password",
    "/customer/signup",
    "/customer/erp-signup",
  ];

  const isPublicPage =
    publicRoutes.includes(pathname) ||
    pathname === '/careers' ||
    /^\/employee-of-the-year\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/?$/i.test(pathname) ||
    /^\/careers\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/?$/i.test(pathname);

  const isPublicAsset =
    ((request.method === "GET" || request.method === "HEAD") &&
      pathname === "/.well-known/microsoft-identity-association.json") ||
    pathname.startsWith("/documents/") ||
    pathname.startsWith("/legal-pages/");

  const isWebhook =
    (request.method === "POST" &&
      pathname === "/api/billing/webhook") ||
    pathname === "/api/admin/verified-login" ||
    pathname === "/api/customer/verified-login" ||
    pathname === "/api/security/turnstile" ||
    pathname === "/api/turnstile" ||
    pathname.startsWith("/api/inbound-email") ||
    (request.method === "POST" && pathname === "/api/twilio/phone-verification") ||
    pathname === "/api/twilio/voice" ||
    pathname === "/api/twilio/status" ||
    (request.method === "POST" &&
      (pathname === "/api/twilio/sms/inbound" ||
       pathname === "/api/twilio/sms/status"));

  if (isPublicPage || isPublicAsset || isWebhook) {
    return NextResponse.next({ request });
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );

          response = NextResponse.next({ request });

          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  // Existing public routes and signed provider callbacks bypass this new check.
  // The default is off; observe mode must be verified before enabling enforcement.
  if (user && !user.is_anonymous && !pathname.startsWith('/api/twilio/')) {
    const access = await checkProtectedIp(request, user.id);
    if (access !== 'allow') {
      return NextResponse.json({error: access==='blocked'?'Access restricted':'Security verification temporarily unavailable'}, {status:access==='blocked'?403:503,headers:{'Cache-Control':'private, no-store'}});
    }
  }
  if (!user) {
    // JAAD_CUSTOMER_API_AUTH_RESPONSE
    if (
      pathname === '/api/customer' ||
      pathname.startsWith('/api/customer/')
    ) {
      const denied = NextResponse.json(
        { error: 'Authentication required' },
        {
          status: 401,
          headers: {
            'Cache-Control': 'private, no-store',
            'X-Content-Type-Options': 'nosniff'
          }
        }
      );

      for (const cookie of response.cookies.getAll()) {
        denied.cookies.set(cookie);
      }

      return denied;
    }

    // Do not redirect public login or signup pages.
    // Keep admin and customer authentication separate.
    const url = request.nextUrl.clone();

    url.pathname = pathname.startsWith("/customer")
      ? "/customer/login"
      : "/admin/login";

    return NextResponse.redirect(url);
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!api/twilio/phone-verification$|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
