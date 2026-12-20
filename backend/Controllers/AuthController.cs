using Microsoft.AspNetCore.Mvc;
using UniqueLow.Api.DTOs;
using UniqueLow.Api.Services;

namespace UniqueLow.Api.Controllers;

[ApiController]
[Route("api/[controller]")]
public class AuthController : ControllerBase
{
    private readonly IAuthService _authService;
    private readonly ITelegramAuthService _telegramAuthService;

    public AuthController(IAuthService authService, ITelegramAuthService telegramAuthService)
    {
        _authService = authService;
        _telegramAuthService = telegramAuthService;
    }

    private int? GetCurrentUserId()
    {
        if (Request.Headers.TryGetValue("X-User-Id", out var userIdHeader) &&
            int.TryParse(userIdHeader, out var userId))
        {
            return userId;
        }

        // Also check Authorization header if present
        if (Request.Headers.TryGetValue("Authorization", out var authHeader))
        {
            var headerStr = authHeader.ToString();
            if (headerStr.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase))
            {
                var token = headerStr.Substring(7).Trim();
                try
                {
                    var decoded = System.Text.Encoding.UTF8.GetString(Convert.FromBase64String(token));
                    var parts = decoded.Split(':');
                    if (parts.Length > 0 && int.TryParse(parts[0], out var tokenUserId))
                    {
                        return tokenUserId;
                    }
                }
                catch
                {
                    // Invalid token format
                }
            }
        }

        return null;
    }

    [HttpPost("register")]
    public async Task<ActionResult<AuthResponseDto>> Register([FromBody] RegisterRequestDto dto)
    {
        if (!ModelState.IsValid)
        {
            return BadRequest(new AuthResponseDto
            {
                Success = false,
                Message = string.Join("; ", ModelState.Values.SelectMany(v => v.Errors).Select(e => e.ErrorMessage))
            });
        }

        var result = await _authService.RegisterAsync(dto);
        if (!result.Success)
        {
            return BadRequest(result);
        }

        return Ok(result);
    }

    [HttpPost("login")]
    public async Task<ActionResult<AuthResponseDto>> Login([FromBody] LoginRequestDto dto)
    {
        if (!ModelState.IsValid)
        {
            return BadRequest(new AuthResponseDto
            {
                Success = false,
                Message = string.Join("; ", ModelState.Values.SelectMany(v => v.Errors).Select(e => e.ErrorMessage))
            });
        }

        var result = await _authService.LoginAsync(dto);
        if (!result.Success)
        {
            return Unauthorized(result);
        }

        return Ok(result);
    }

    /// <summary>Telegram Mini App: signs in the account linked to the Telegram user in the signed launch data.</summary>
    [HttpPost("telegram")]
    public async Task<ActionResult<AuthResponseDto>> TelegramSignIn([FromBody] TelegramLoginRequestDto dto)
    {
        var result = await _telegramAuthService.SignInAsync(dto.InitData);
        return ToActionResult(result);
    }

    /// <summary>Telegram Mini App: checks the password and links this account to the Telegram user.</summary>
    [HttpPost("telegram/link")]
    public async Task<ActionResult<AuthResponseDto>> TelegramLink([FromBody] TelegramLinkRequestDto dto)
    {
        if (!ModelState.IsValid)
        {
            return BadRequest(new AuthResponseDto
            {
                Success = false,
                Message = string.Join("; ", ModelState.Values.SelectMany(v => v.Errors).Select(e => e.ErrorMessage))
            });
        }

        var result = await _telegramAuthService.LinkAsync(dto);
        return ToActionResult(result);
    }

    private ActionResult<AuthResponseDto> ToActionResult(TelegramAuthResult result) => result.Status switch
    {
        TelegramAuthStatus.Success => Ok(result.Response),
        TelegramAuthStatus.NotLinked => NotFound(result.Response),
        TelegramAuthStatus.NotConfigured => StatusCode(StatusCodes.Status503ServiceUnavailable, result.Response),
        _ => Unauthorized(result.Response)
    };

    [HttpGet("me")]
    public async Task<ActionResult<UserDto>> GetMe()
    {
        var userId = GetCurrentUserId();
        if (!userId.HasValue || userId.Value <= 0)
        {
            return Unauthorized(new { message = "You are not logged in." });
        }

        var user = await _authService.GetUserByIdAsync(userId.Value);
        if (user == null)
        {
            return NotFound(new { message = "User not found." });
        }

        return Ok(user);
    }

    [HttpGet("test-profiles")]
    public ActionResult<IEnumerable<TestProfileDto>> GetTestProfiles()
    {
        var profiles = _authService.GetTestProfiles();
        return Ok(profiles);
    }
}
