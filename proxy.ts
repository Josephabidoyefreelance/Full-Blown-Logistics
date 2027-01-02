
import { checkProtectedIp } from "@/lib/security/ip-access";
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

export async function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  // Only these anonymous, read-only public discovery and marketing routes.
  const seoPublicPaths = new Set([
    "/robots.txt", "/sitemap.xml", "/services/haulage-freight",
    "/services/delivery-coordination", "/services/shipment-visibility",
    "/services/business-logistics-support",
  ]);
  if ((request.method === "GET" || request.method === "HEAD") && seoPublicPaths.has(pathname)) {
    return NextResponse.next({ request });
  }

  // Exact anonymous intake routes; their server actions verify Turnstile and scope every insert.
  if (['GET','HEAD','POST'].includes(request.method) && ['/request-quote','/book-shipment'].includes(pathname)) {
    const response = NextResponse.next({ request });
    response.headers.set('Cache-Control', 'private, no-store');
    response.headers.set('X-Robots-Tag', 'noindex, nofollow');
    return response;
  }

  // Do not expose copied customer ERP APIs before tenant isolation is verified.
  // This also blocks direct HTTP calls that bypass the workspace React layout.
  if (
    process.env.CUSTOMER_ERP_TENANT_MODE !== 'enabled' &&
    (pathname === '/customer/dashboard/workspace' ||
      pathname.startsWith('/customer/dashboard/workspace/'))
  ) {
    return new NextResponse('Customer ERP workspace is locked pending tenant-isolation verification.', { status: 503 });
  }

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
    "/customer/signup",
    "/customer/reset-password",
    "/customer/erp-signup",
  ];

  const isPublicPage =
    publicRoutes.includes(pathname) ||
    pathname === '/careers' ||
    /^\/survey\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/?$/i.test(pathname) ||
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
    pathname === "/api/twilio/voice" ||
    pathname === "/api/twilio/status";

  const isVisitorChat = pathname === "/api/visitor-chat" && (request.method === "GET" || request.method === "POST");
  // Public visitor attachments use their own HttpOnly session, not CRM login.
  // Only the exact attachment endpoint and methods are exempted; its handler
  // must still validate the cookie, conversation and recorded attachment.
  const visitorToken = request.cookies.get('jaad_visitor_session')?.value || '';
  const isVisitorAttachment =
    pathname === '/api/chat-attachments/visitor' &&
    /^[0-9a-f]{64}$/.test(visitorToken) &&
    (request.method === 'POST' ||
      (request.method === 'GET' &&
        (request.nextUrl.searchParams.get('path') || '').startsWith('public-visitor/')));
  if (isPublicPage || isPublicAsset || isWebhook || isVisitorChat || isVisitorAttachment) {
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
    error: authError,
  } = await supabase.auth.getUser();

  const customerPage = pathname === '/customer/dashboard' || pathname.startsWith('/customer/dashboard/');
  // A temporary Auth transport failure must never be interpreted as a valid
  // session or as a deliberate sign-out. Retry without exposing protected data.
  if (customerPage && authError && (authError.name === 'AuthRetryableFetchError' || (authError.status ?? 0) >= 500)) {
    const retry = new NextResponse('Sign-in verification is temporarily unavailable. Refresh this page to retry.', {
      status: 503, headers: { 'Cache-Control': 'private, no-store', 'Retry-After': '5' }
    });
    for (const cookie of response.cookies.getAll()) retry.cookies.set(cookie);
    return retry;
  }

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
      pathname.startsWith('/api/customer/') ||
      (pathname === '/api/billing/checkout' && request.method === 'POST')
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

    const billingReturn = pathname === '/api/billing/callback' && request.method === 'GET';
    url.pathname = pathname.startsWith("/customer") || billingReturn
      ? "/customer/login"
      : "/admin/login";
    if (billingReturn) {
      // No attempt is activated here, even when a transaction reference is present.
      url.search = '';
      url.searchParams.set('next', '/customer/dashboard/packages');
    }
    const denied = NextResponse.redirect(url);
    if (customerPage || billingReturn) {
      for (const cookie of response.cookies.getAll()) denied.cookies.set(cookie);
      denied.headers.set('Cache-Control', 'private, no-store');
    }
    return denied;
  }

  if (customerPage || pathname === '/api/billing/callback') response.headers.set('Cache-Control', 'private, no-store');
  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
