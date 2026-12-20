using Microsoft.EntityFrameworkCore;
using UniqueLow.Api.Models;

namespace UniqueLow.Api.Data;

public class AppDbContext : DbContext
{
    public AppDbContext(DbContextOptions<AppDbContext> options) : base(options)
    {
    }

    public DbSet<User> Users => Set<User>();
    public DbSet<AuctionItem> AuctionItems => Set<AuctionItem>();
    public DbSet<AuctionRegistration> AuctionRegistrations => Set<AuctionRegistration>();
    public DbSet<Bid> Bids => Set<Bid>();
    public DbSet<TopUpRequest> TopUpRequests => Set<TopUpRequest>();
    public DbSet<PaymentTransaction> PaymentTransactions => Set<PaymentTransaction>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        base.OnModelCreating(modelBuilder);

        // One site account per Telegram account (Mini App sign-in)
        modelBuilder.Entity<User>()
            .HasIndex(u => u.TelegramUserId)
            .IsUnique();

        // Prevent duplicate registration by the same user on the same auction
        modelBuilder.Entity<PaymentTransaction>()
            .HasIndex(p => p.TxRef)
            .IsUnique();

        modelBuilder.Entity<AuctionRegistration>()
            .HasIndex(r => new { r.AuctionItemId, r.UserId })
            .IsUnique();

        // Prevent multiple bids by the same user on the same auction (one bid per auction limit)
        modelBuilder.Entity<Bid>()
            .HasIndex(b => new { b.AuctionItemId, b.UserId })
            .IsUnique();

        // Index on AuctionItemId and Amount for rapid lowest unique bid calculation
        modelBuilder.Entity<Bid>()
            .HasIndex(b => new { b.AuctionItemId, b.Amount });

        // Configure cascade deletes
        modelBuilder.Entity<AuctionRegistration>()
            .HasOne(r => r.AuctionItem)
            .WithMany(a => a.Registrations)
            .HasForeignKey(r => r.AuctionItemId)
            .OnDelete(DeleteBehavior.Cascade);

        modelBuilder.Entity<Bid>()
            .HasOne(b => b.AuctionItem)
            .WithMany(a => a.Bids)
            .HasForeignKey(b => b.AuctionItemId)
            .OnDelete(DeleteBehavior.Cascade);

        // Winner user relationship
        modelBuilder.Entity<AuctionItem>()
            .HasOne(a => a.WinnerUser)
            .WithMany()
            .HasForeignKey(a => a.WinnerUserId)
            .OnDelete(DeleteBehavior.SetNull);

        // Seller user relationship
        modelBuilder.Entity<AuctionItem>()
            .HasOne(a => a.SellerUser)
            .WithMany()
            .HasForeignKey(a => a.SellerUserId)
            .OnDelete(DeleteBehavior.SetNull);
    }
}
